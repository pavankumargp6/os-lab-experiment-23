#!/usr/bin/env node
/*
 * server.js -- local web frontend for the REAL PROC_MONITOR kernel module.
 *
 * It serves monitor_real.html and exposes three API endpoints:
 *   GET /api/info  -> kernel version, module build status, root check
 *   GET /api/scan  -> one real insmod -> dmesg -> rmmod cycle inside WSL2
 *                     (optional &load=1..8 spawns temporary `yes` CPU loaders,
 *                      so filter_state=0 shows several real Running tasks)
 *   GET /api/live  -> Server-Sent Events stream repeating the real scan
 *                     (interval ms, default 2000) for the live dashboard
 *
 * No mock data: every scan runs scan.sh as root in Ubuntu WSL, loads the
 * actual .ko into the running WSL2 kernel, reads the real dmesg output, and
 * unloads the module again.
 *
 * Start:  node server.js        (or double-click start_frontend.bat)
 * Open:   http://127.0.0.1:8090
 */

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const PORT = Number(process.env.PORT || 8090);
const HOST = process.env.HOST || '127.0.0.1';
const PROJECT_DIR = __dirname;
const DISTRO = process.env.WSL_DISTRO || 'Ubuntu';
const SCAN_SCRIPT = path.join(PROJECT_DIR, 'scan.sh');
const WSL_PROJECT_DIR = toWslPath(PROJECT_DIR);
const WSL_SCAN_SCRIPT = toWslPath(SCAN_SCRIPT);

function toWslPath(winPath) {
    const match = /^([A-Za-z]):[\\/](.*)$/.exec(winPath);
    if (!match) return winPath.replace(/\\/g, '/');
    return '/mnt/' + match[1].toLowerCase() + '/' + match[2].replace(/\\/g, '/');
}

function runFile(command, args, timeout) {
    return new Promise(resolve => {
        execFile(command, args, {
            timeout: timeout,
            windowsHide: true,
            maxBuffer: 16 * 1024 * 1024
        }, (error, stdout, stderr) => {
            resolve({ error: error, stdout: stdout || '', stderr: stderr || '' });
        });
    });
}

function runWsl(args, timeout) {
    return runFile('wsl.exe', ['-d', DISTRO].concat(args), timeout);
}

function commandError(result) {
    if (result.error && (result.error.killed || result.error.code === 'ETIMEDOUT')) {
        return 'WSL command timed out';
    }
    const stderr = (result.stderr || '').trim();
    if (stderr) return stderr;
    if (result.error) return result.error.message;
    return 'WSL command failed';
}

function parseKeyValues(text) {
    const values = {};
    for (const line of text.split(/\r?\n/)) {
        const index = line.indexOf('=');
        if (index > 0) values[line.slice(0, index).trim()] = line.slice(index + 1).trim();
    }
    return values;
}

/* ------------------------------------------------------------------ */
/*  /api/info                                                          */
/* ------------------------------------------------------------------ */

const PROBE_COMMAND = [
    'printf "KERNEL=%s\\n" "$(uname -r)"',
    'printf "EUID=%s\\n" "$(id -u)"',
    'command -v insmod >/dev/null && echo INSMOD=1 || echo INSMOD=0',
    'command -v dmesg >/dev/null && echo DMESG=1 || echo DMESG=0',
    'grep -q "^proc_monitor " /proc/modules && echo FILTER_LOADED=1 || echo FILTER_LOADED=0',
    'grep -q "^proc_monitor_basic " /proc/modules && echo BASIC_LOADED=1 || echo BASIC_LOADED=0'
].join('; ');

let infoCache = null;
let infoCacheAt = 0;

async function getInfo(force) {
    if (!force && infoCache && Date.now() - infoCacheAt < 5000) return infoCache;

    const payload = {
        ok: false,
        backend: 'wsl2',
        distro: DISTRO,
        kernel: null,
        isRoot: false,
        tools: { insmod: false, dmesg: false },
        built: {
            filter: fs.existsSync(path.join(PROJECT_DIR, 'proc_monitor.ko')),
            basic: fs.existsSync(path.join(PROJECT_DIR, 'proc_monitor_basic.ko'))
        },
        loaded: { filter: false, basic: false },
        projectDirWin: PROJECT_DIR,
        projectDirWsl: WSL_PROJECT_DIR,
        error: null
    };

    const result = await runWsl(['-u', 'root', '--', 'bash', '-c', PROBE_COMMAND], 20000);
    if (result.error) {
        payload.error = commandError(result);
    } else {
        const values = parseKeyValues(result.stdout);
        payload.kernel = values.KERNEL || null;
        payload.isRoot = values.EUID === '0';
        payload.tools.insmod = values.INSMOD === '1';
        payload.tools.dmesg = values.DMESG === '1';
        payload.loaded.filter = values.FILTER_LOADED === '1';
        payload.loaded.basic = values.BASIC_LOADED === '1';
        payload.ok = Boolean(payload.kernel && payload.isRoot &&
                             payload.tools.insmod && payload.tools.dmesg);
        if (!payload.ok) {
            payload.error = 'WSL2 is reachable, but module tools are not available as root.';
        }
    }

    infoCache = payload;
    infoCacheAt = Date.now();
    return payload;
}

/* ------------------------------------------------------------------ */
/*  /api/scan                                                          */
/* ------------------------------------------------------------------ */

const ROW_PATTERN = /^\[\s*[\d.]+\]\s+PROC_MONITOR:\s+(\d+)\s+(\d+)\s+(.+?)\s+(\d+)\s+(-?\d+)\s+((?:Running|Sleeping|DiskSleep|Stopped|Zombie|Dead|Idle|Traced|Parked|Unknown)\s+\([A-Za-z?]\))\s+\[(-?\d+)\]\s*$/;
const MATCHED_PATTERN = /PROC_MONITOR: matched (\d+) of (\d+) processes/;
const TOTAL_PATTERN = /PROC_MONITOR: total processes found: (\d+)/;
const SUMMARY_PATTERN = /PROC_MONITOR: summary -> Running\(R\)=(\d+) Sleeping\(S\)=(\d+) DiskSleep\(D\)=(\d+) Stopped\(T\)=(\d+) Zombie\(Z\)=(\d+) Other=(\d+)/;

function parseScanOutput(stdout) {
    const parsed = {
        kernel: null,
        loaded: null,
        unloaded: null,
        errors: [],
        rows: [],
        log: [],
        total: 0,
        matched: 0,
        summary: null
    };

    const dmesg = [];
    let insideDmesg = false;

    for (const line of stdout.split(/\r?\n/)) {
        if (line.startsWith('@@KERNEL ')) parsed.kernel = line.slice(9).trim();
        else if (line.startsWith('@@LOADED ')) parsed.loaded = line.slice(9).trim();
        else if (line.startsWith('@@UNLOADED ')) parsed.unloaded = line.slice(11).trim();
        else if (line.startsWith('@@ERROR ')) parsed.errors.push(line.slice(8).trim());
        else if (line === '@@DMESG_BEGIN') insideDmesg = true;
        else if (line === '@@DMESG_END') insideDmesg = false;
        else if (insideDmesg && line.trim()) dmesg.push(line.trimEnd());
    }

    /* Keep only the block produced by this load (the last one in dmesg). */
    let start = -1;
    for (let i = dmesg.length - 1; i >= 0; i--) {
        if (/PROC_MONITOR:.*process list/.test(dmesg[i])) {
            start = i;
            break;
        }
    }
    const block = start >= 0 ? dmesg.slice(start) : dmesg;
    const text = block.join('\n');
    parsed.log = block;

    for (const line of block) {
        const match = ROW_PATTERN.exec(line);
        if (!match) continue;
        parsed.rows.push({
            pid: Number(match[1]),
            ppid: Number(match[2]),
            name: match[3].trim(),
            uid: Number(match[4]),
            prio: Number(match[5]),
            state: match[6],
            raw: Number(match[7])
        });
    }

    const matched = MATCHED_PATTERN.exec(text);
    const totalOnly = TOTAL_PATTERN.exec(text);
    if (matched) {
        parsed.matched = Number(matched[1]);
        parsed.total = Number(matched[2]);
    } else if (totalOnly) {
        parsed.total = Number(totalOnly[1]);
        parsed.matched = parsed.rows.length;
    } else {
        parsed.total = parsed.rows.length;
        parsed.matched = parsed.rows.length;
    }

    const summary = SUMMARY_PATTERN.exec(text);
    if (summary) {
        parsed.summary = {
            R: Number(summary[1]),
            S: Number(summary[2]),
            D: Number(summary[3]),
            T: Number(summary[4]),
            Z: Number(summary[5]),
            other: Number(summary[6])
        };
    }

    return parsed;
}

async function performScan(options) {
    const started = Date.now();
    const result = await runWsl([
        '-u', 'root', '--',
        'bash', WSL_SCAN_SCRIPT,
        options.mode, String(options.state), options.name, String(options.load || 0)
    ], 60000);
    const duration = Date.now() - started;
    const parsed = parseScanOutput(result.stdout);

    let error = parsed.errors.join('; ').trim();
    if (!error && result.error) error = commandError(result);

    if (error) {
        return {
            ok: false,
            error: error,
            stderr: (result.stderr || '').trim() || undefined,
            duration_ms: duration
        };
    }

    const command = options.mode === 'basic'
        ? 'insmod proc_monitor_basic.ko'
        : 'insmod proc_monitor.ko filter_state=' + options.state +
          (options.name ? ' filter_name=' + options.name : '');

    return {
        ok: true,
        mode: options.mode,
        state: options.state,
        name: options.name,
        load: options.load || 0,
        kernel: parsed.kernel,
        command: command,
        duration_ms: duration,
        total: parsed.total,
        matched: parsed.matched,
        summary: parsed.summary,
        rows: parsed.rows,
        log: parsed.log,
        loaded: parsed.loaded,
        unloaded: parsed.unloaded,
        stderr: (result.stderr || '').trim() || undefined
    };
}

/* Serialize scans: only one insmod/dmesg/rmmod cycle at a time. */
let scanQueue = Promise.resolve();

function queueScan(options) {
    const task = scanQueue.then(() => performScan(options));
    scanQueue = task.then(() => undefined, () => undefined);
    return task;
}

/* ------------------------------------------------------------------ */
/*  HTTP                                                               */
/* ------------------------------------------------------------------ */

function sendJson(response, payload, status) {
    response.writeHead(status || 200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*'
    });
    response.end(JSON.stringify(payload));
}

function sendText(response, status, text) {
    response.writeHead(status, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store'
    });
    response.end(text);
}

function serveFile(response, name) {
    fs.readFile(path.join(PROJECT_DIR, name), (error, data) => {
        if (error) return sendText(response, 500, 'Cannot read ' + name + ': ' + error.message);
        response.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store'
        });
        response.end(data);
    });
}

function parseScanOptions(url) {
    const mode = url.searchParams.get('mode') === 'basic' ? 'basic' : 'filter';
    const stateRaw = url.searchParams.get('state') || '-1';

    if (!/^-?\d{1,3}$/.test(stateRaw)) {
        return { error: 'invalid filter_state' };
    }
    const state = Number(stateRaw);
    if (state < -1 || state > 255) {
        return { error: 'filter_state must be between -1 and 255' };
    }

    const name = (url.searchParams.get('name') || '').trim();
    if (name.length > 32) {
        return { error: 'filter_name is too long (max 32 characters)' };
    }
    if (/[^\x20-\x7E]/.test(name)) {
        return { error: 'filter_name must be printable ASCII' };
    }

    const loadRaw = url.searchParams.get('load') || '0';
    if (!/^\d{1,2}$/.test(loadRaw)) {
        return { error: 'invalid load value' };
    }
    const load = Number(loadRaw);
    if (load > 8) {
        return { error: 'load must be between 0 and 8' };
    }

    return { options: { mode: mode, state: state, name: name, load: load } };
}

async function handleScan(url, response) {
    const parsed = parseScanOptions(url);
    if (parsed.error) {
        return sendJson(response, { ok: false, error: parsed.error }, 400);
    }
    const result = await queueScan(parsed.options);
    sendJson(response, result, result.ok ? 200 : 500);
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function writeSse(response, event, payload) {
    if (response.writableEnded || response.destroyed) return false;
    response.write('event: ' + event + '\n');
    response.write('data: ' + JSON.stringify(payload) + '\n\n');
    return true;
}

/* Server-Sent Events: repeat the real scan and push every result. */
async function handleLive(url, request, response) {
    const parsed = parseScanOptions(url);
    if (parsed.error) {
        return sendJson(response, { ok: false, error: parsed.error }, 400);
    }

    const intervalRaw = url.searchParams.get('interval') || '2000';
    if (!/^\d{1,5}$/.test(intervalRaw)) {
        return sendJson(response, { ok: false, error: 'invalid interval' }, 400);
    }
    const interval = Math.min(10000, Math.max(1000, Number(intervalRaw)));

    response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
        'Access-Control-Allow-Origin': '*'
    });
    response.write('retry: 2000\n\n');

    let closed = false;
    const stop = () => { closed = true; };
    request.on('aborted', stop);
    response.on('close', stop);
    response.on('error', stop);

    let count = 0;
    while (!closed && !response.writableEnded && !response.destroyed) {
        const started = Date.now();
        const result = await queueScan(parsed.options);
        if (closed || response.writableEnded || response.destroyed) break;

        count++;
        const live = { count: count, interval_ms: interval };
        const sent = result.ok
            ? writeSse(response, 'scan', Object.assign({}, result, { live: live }))
            : writeSse(response, 'scanerror', { ok: false, error: result.error, live: live });
        if (!sent) break;

        const remaining = interval - (Date.now() - started);
        await sleep(remaining > 0 ? remaining : 50);
    }

    if (!response.writableEnded && !response.destroyed) {
        try { response.end(); } catch (error) { /* client already gone */ }
    }
}

const server = http.createServer(async (request, response) => {
    try {
        if (request.method !== 'GET') {
            return sendJson(response, { ok: false, error: 'method not allowed' }, 405);
        }

        const url = new URL(request.url, 'http://localhost');
        const pathname = url.pathname;

        if (pathname === '/api/info') {
            return sendJson(response, await getInfo(url.searchParams.get('force') === '1'));
        }
        if (pathname === '/api/scan') {
            return await handleScan(url, response);
        }
        if (pathname === '/api/live') {
            return await handleLive(url, request, response);
        }
        if (pathname === '/' || pathname === '/monitor_real.html') {
            return serveFile(response, 'monitor_real.html');
        }
        if (pathname === '/monitor.html') {
            return serveFile(response, 'monitor.html');
        }
        if (pathname === '/favicon.ico') {
            response.writeHead(204);
            return response.end();
        }
        sendText(response, 404, 'Not found');
    } catch (error) {
        if (response.headersSent) {
            if (!response.writableEnded) {
                try { response.end(); } catch (closeError) { /* ignore */ }
            }
            return;
        }
        sendJson(response, { ok: false, error: error.message }, 500);
    }
});

server.on('error', error => {
    if (error.code === 'EADDRINUSE') {
        console.error('\nPort ' + PORT + ' is already in use.');
        console.error('Close the other backend, or run with another port:');
        console.error('  PowerShell: $env:PORT=8091; node server.js\n');
    } else {
        console.error(error);
    }
    process.exit(1);
});

if (!fs.existsSync(SCAN_SCRIPT)) {
    console.error('Missing scan.sh next to server.js');
    process.exit(1);
}

server.listen(PORT, HOST, () => {
    console.log('');
    console.log('============================================================');
    console.log(' PROC_MONITOR -- real kernel module frontend');
    console.log(' Backend : WSL2 distro "' + DISTRO + '" (commands run as root)');
    console.log(' Project : ' + PROJECT_DIR);
    console.log(' Open    : http://' + HOST + ':' + PORT);
    console.log(' Stop    : Ctrl+C');
    console.log('============================================================');
    console.log('');
});
