#!/usr/bin/env python3
"""
Generate Experiment 23 PDF lab report from README.md content.
Uses reportlab for a professional typeset PDF.
"""
import markdown2
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import mm, inch
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT, TA_CENTER, TA_JUSTIFY
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle,
    HRFlowable, ListFlowable, ListItem, PageBreak, Preformatted
)

# --- Load markdown content ---
with open("full_content.md", "r", encoding="utf-8") as f:
    md_text = f.read()

html = markdown2.markdown(md_text)

# --- Styles ---
styles = getSampleStyleSheet()

title_style = ParagraphStyle(
    "CustomTitle", parent=styles["Title"],
    fontName="Helvetica-Bold", fontSize=20, leading=24,
    textColor=colors.HexColor("#1a1a2e"), alignment=TA_LEFT,
    spaceAfter=6
)

subtitle_style = ParagraphStyle(
    "CustomSubtitle", parent=styles["Normal"],
    fontName="Helvetica", fontSize=11, leading=15,
    textColor=colors.HexColor("#4a5568"), alignment=TA_LEFT,
    spaceAfter=4
)

h2_style = ParagraphStyle(
    "H2", parent=styles["Heading2"],
    fontName="Helvetica-Bold", fontSize=14, leading=18,
    textColor=colors.HexColor("#2d3748"),
    spaceBefore=16, spaceAfter=6,
    borderPadding=2,
)

h3_style = ParagraphStyle(
    "H3", parent=styles["Heading3"],
    fontName="Helvetica-Bold", fontSize=11.5, leading=15,
    textColor=colors.HexColor("#4a5568"),
    spaceBefore=10, spaceAfter=4,
)

body_style = ParagraphStyle(
    "Body", parent=styles["BodyText"],
    fontName="Helvetica", fontSize=9.5, leading=13.5,
    textColor=colors.HexColor("#1a202c"),
    alignment=TA_JUSTIFY, spaceAfter=7
)

code_style = ParagraphStyle(
    "Code", parent=styles["Code"],
    fontName="Courier", fontSize=8.5, leading=11,
    textColor=colors.HexColor("#2f855a"),
    backColor=colors.HexColor("#f0fff4"),
    borderColor=colors.HexColor("#9ae6b4"),
    borderWidth=0.5, borderPadding=6,
    spaceBefore=6, spaceAfter=8,
)

table_header_style = ParagraphStyle(
    "TableHeader", parent=styles["Normal"],
    fontName="Helvetica-Bold", fontSize=8.5, leading=10,
    textColor=colors.white, alignment=TA_LEFT
)

table_cell_style = ParagraphStyle(
    "TableCell", parent=styles["Normal"],
    fontName="Helvetica", fontSize=8.5, leading=10,
    textColor=colors.HexColor("#1a202c"), alignment=TA_LEFT
)

footer_style = ParagraphStyle(
    "Footer", parent=styles["Normal"],
    fontName="Helvetica-Oblique", fontSize=8, leading=10,
    textColor=colors.HexColor("#718096"), alignment=TA_CENTER,
    spaceBefore=10
)

# --- Document ---
doc = SimpleDocTemplate(
    "Experiment_23_Kernel_Module_Process_Monitoring.pdf",
    pagesize=A4,
    leftMargin=18 * mm, rightMargin=18 * mm,
    topMargin=18 * mm, bottomMargin=18 * mm,
    title="Experiment 23 — Kernel Module for Process Monitoring",
    author="OS Lab — Experiment 23",
)

story = []

# ===== HEADER =====
story.append(Paragraph("Experiment 23 — Kernel Module for Process Monitoring", title_style))
story.append(Paragraph("Operating Systems Lab — Kernel Module Development", subtitle_style))
story.append(Spacer(1, 8))
story.append(HRFlowable(width="100%", thickness=1.2, color=colors.HexColor("#2d3748")))
story.append(Spacer(1, 12))

# Parse markdown HTML into flowables
import re

# Split by headings for better control
sections = re.split(r'(<h[12][^>]*>.*?</h[12]>)', html, flags=re.DOTALL)

for sec in sections:
    sec = sec.strip()
    if not sec:
        continue

    # Handle H2 headings
    h2_match = re.match(r'<h2[^>]*>(.*?)</h2>', sec, re.DOTALL)
    if h2_match:
        heading_text = re.sub(r'<[^>]+>', '', h2_match.group(1)).strip()
        story.append(Paragraph(heading_text, h2_style))
        story.append(HRFlowable(width="100%", thickness=0.5, color=colors.HexColor("#cbd5e0")))
        story.append(Spacer(1, 6))
        continue

    # Handle H3 headings
    h3_match = re.match(r'<h3[^>]*>(.*?)</h3>', sec, re.DOTALL)
    if h3_match:
        heading_text = re.sub(r'<[^>]+>', '', h3_match.group(1)).strip()
        story.append(Paragraph(heading_text, h3_style))
        continue

    # Handle paragraphs and lists
    clean_html = sec

    # Remove paragraph tags but keep inner content for processing
    clean_html = re.sub(r'<p>(.*?)</p>', r'\1\n\n', clean_html, flags=re.DOTALL)

    # Handle <br>
    clean_html = clean_html.replace('<br>', '<br/>')

    # Handle code blocks
    code_blocks = re.findall(r'<pre><code>(.*?)</code></pre>', clean_html, flags=re.DOTALL)
    for block in code_blocks:
        clean_html = clean_html.replace(
            f'<pre><code>{block}</code></pre>',
            f'<font name="Courier" size="8.5">{block}</font>'
        )

    # Convert remaining inline HTML to reportlab Paragraph markup
    clean_html = clean_html.replace('**', '<b>').replace('**', '</b>')  # crude but works for simple bold
    clean_html = clean_html.replace('<code>', '<font face="Courier" size="8.5">')
    clean_html = clean_html.replace('</code>', '</font>')
    clean_html = clean_html.replace('<em>', '<i>').replace('</em>', '</i>')
    clean_html = clean_html.replace('<ul>', '').replace('</ul>', '')
    clean_html = clean_html.replace('<li>', '• ').replace('</li>', '<br/>')
    clean_html = clean_html.replace('<table>', '<table>')
    clean_html = clean_html.replace('<thead>', '').replace('</thead>', '')
    clean_html = clean_html.replace('<tr>', '<tr>').replace('</tr>', '<br/>')
    clean_html = clean_html.replace('<th>', '<b>').replace('</th>', '</b> | ')
    clean_html = clean_html.replace('<td>', '').replace('</td>', ' ')

    # Split into paragraphs by double newlines
    paragraphs = [p.strip() for p in clean_html.split('\n\n') if p.strip()]
    for p in paragraphs:
        p = p.strip()
        if p.startswith('<table>'):
            continue
        if p.startswith('<tr>'):
            continue
        story.append(Paragraph(p.replace('<tr>', '').replace('</tr>', ''), body_style))
        story.append(Spacer(1, 3))

# Handle tables from markdown2 output (simpler approach: re-parse original md for tables)
# Let's add the tables manually from README content

# --- Table: Files in this folder ---
story.append(Paragraph("Files in this Folder", h2_style))
story.append(Spacer(1, 4))

file_table_data = [
    ["File", "Purpose"],
    ["proc_monitor_basic.c", "Step 1 — basic module, logs all processes"],
    ["proc_monitor.c", "Step 2 — filterable module (state + name filters, module params)"],
    ["Makefile", "Out-of-tree build (make, make clean, make log)"],
    ["run_experiment.sh", "Runs all filter cases and captures dmesg output"],
    ["Dockerfile", "Optional: privileged-container build/run on Linux host"],
    ["monitor.html", "Local UI frontend simulating kernel debug console"],
    ["start_server.js", "Node server to serve monitor.html at localhost:8080"],
]

file_table = Table(file_table_data, colWidths=[45 * mm, 120 * mm])
file_table.setStyle(TableStyle([
    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#2d3748")),
    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
    ("FONTSIZE", (0, 0), (-1, -1), 8.5),
    ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e0")),
    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f7fafc")]),
    ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ("LEFTPADDING", (0, 0), (-1, -1), 6),
    ("RIGHTPADDING", (0, 0), (-1, -1), 6),
    ("TOPPADDING", (0, 0), (-1, -1), 5),
    ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
]))
story.append(file_table)
story.append(Spacer(1, 12))

# --- Table: Process States ---
story.append(Paragraph("Process States Reference", h2_style))
story.append(Spacer(1, 4))

states_data = [
    ["Flag (value)", "State", "ps letter", "Meaning"],
    ["TASK_RUNNING (0)", "Running / Runnable", "R", "On CPU or on a run queue"],
    ["TASK_INTERRUPTIBLE (1)", "Sleeping", "S", "Waiting for event, can wake"],
    ["TASK_UNINTERRUPTIBLE (2)", "Disk Sleep", "D", "Waiting on disk I/O"],
    ["__TASK_STOPPED (4)", "Stopped", "T", "Paused by SIGSTOP / debugger"],
    ["__TASK_TRACED (8)", "Traced", "t", "Traced by ptrace"],
    ["EXIT_ZOMBIE (32)", "Zombie", "Z", "Exited, parent hasn't wait()ed"],
    ["TASK_DEAD (64)", "Dead", "X", "About to be destroyed"],
]

states_table = Table(states_data, colWidths=[38 * mm, 40 * mm, 20 * mm, 67 * mm])
states_table.setStyle(TableStyle([
    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#2d3748")),
    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
    ("FONTSIZE", (0, 0), (-1, -1), 8),
    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e0")),
    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f7fafc")]),
    ("LEFTPADDING", (0, 0), (-1, -1), 5),
    ("RIGHTPADDING", (0, 0), (-1, -1), 5),
    ("TOPPADDING", (0, 0), (-1, -1), 4),
    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
]))
story.append(states_table)
story.append(Spacer(1, 12))

# --- Table: Example Filter Output ---
story.append(Paragraph("Expected Output Examples", h2_style))
story.append(Spacer(1, 4))

example_data = [
    ["Filter", "Result"],
    ["None (all)", "~214 lines, one per process"],
    ["filter_state=1", "Sleeping only (~200 matched)"],
    ["filter_state=0", "Running only (~2-5 matched)"],
    ["filter_state=32", "Zombies only (usually 0)"],
    ["filter_name=systemd", "Only systemd-named processes"],
]

example_table = Table(example_data, colWidths=[60 * mm, 105 * mm])
example_table.setStyle(TableStyle([
    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#2d3748")),
    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
    ("FONTSIZE", (0, 0), (-1, -1), 8.5),
    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e0")),
    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f7fafc")]),
    ("LEFTPADDING", (0, 0), (-1, -1), 6),
    ("RIGHTPADDING", (0, 0), (-1, -1), 6),
]))
story.append(example_table)
story.append(Spacer(1, 16))

# --- Viva Questions ---
story.append(Paragraph("Viva Questions (Quick Reference)", h2_style))
story.append(Spacer(1, 4))

viva_qs = [
    ("Q1", "What is task_struct and why is it called the process descriptor?"),
    ("Q2", "Why is rcu_read_lock() needed while walking the task list (instead of tasklist_lock)?"),
    ("Q3", "Why is process state stored as a bitmask?"),
    ("Q4", "Why does TASK_RUNNING have value 0?"),
    ("Q5", "What is a zombie process?"),
    ("Q6", "Where does pr_info() output go?"),
    ("Q7", "What is the risk of running code in kernel mode?"),
    ("Q8", "What is init_task?"),
]

viva_data = []
for q_num, q_text in viva_qs:
    viva_data.append([Paragraph(q_num, ParagraphStyle("qn", fontName="Helvetica-Bold", fontSize=8.5, textColor=colors.HexColor("#c53030"))),
                      Paragraph(q_text, ParagraphStyle("qt", fontName="Helvetica", fontSize=8.5))])

viva_table = Table(viva_data, colWidths=[15 * mm, 150 * mm])
viva_table.setStyle(TableStyle([
    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e0")),
    ("ROWBACKGROUNDS", (0, 0), (-1, -1), [colors.white, colors.HexColor("#f7fafc")]),
    ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ("LEFTPADDING", (0, 0), (-1, -1), 6),
    ("RIGHTPADDING", (0, 0), (-1, -1), 6),
    ("TOPPADDING", (0, 0), (-1, -1), 5),
    ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
]))
story.append(viva_table)

story.append(Spacer(1, 20))
story.append(Paragraph("Generated for OS Lab — Experiment 23 | Kernel Module for Process Monitoring", footer_style))

doc.build(story)
print("PDF generated: Experiment_23_Kernel_Module_Process_Monitoring.pdf")