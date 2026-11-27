# 5단계 표본: 한국어 · 영어 · 표가 섞인 같은 원문을 PDF(PyMuPDF Story) · DOCX(직접 쓴 OOXML) · HTML(Chromium 인쇄용)로 만든다.
# 원문 구조는 source.json 에 남겨 추출 결과와 비교한다(compare_extract.mjs).
# 사용: python -I make_samples.py <출력 폴더>   (PyMuPDF 필요, 한글 글꼴 C:/Windows/Fonts/malgun.ttf)
import html
import json
import os
import sys
import zipfile

out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "out")
os.makedirs(out, exist_ok=True)

doc = {
    "title": "냉각 설비 점검 지침 (Cooling Plant Inspection Guide)",
    "sections": [
        {"heading": "1. 개요", "paragraphs": [
            "이 지침은 제2공장 냉각 설비의 정기 점검 절차를 정리한 것이다. 냉각수 순환 펌프, 판형 열교환기, 냉각탑 송풍기를 대상으로 하며 점검 주기와 기록 양식을 함께 정한다.",
            "냉각수는 412 운용시간마다 교체하고, 교체 전후의 전기전도도와 pH 를 기록한다. 전도도가 1,800 µS/cm 를 넘으면 교체 시점과 관계없이 즉시 보충수를 넣는다.",
        ]},
        {"heading": "2. Scope and responsibilities", "paragraphs": [
            "This guide applies to the closed-loop cooling system in Plant 2. The shift supervisor owns the weekly walk-down, while the maintenance planner schedules the quarterly teardown of the plate heat exchanger.",
            "Record every reading in the CMMS within 24 hours. If a pump vibration exceeds 7.1 mm/s RMS, stop the pump, tag it out, and notify the reliability engineer before restarting.",
        ]},
        {"heading": "3. 점검 주기표", "paragraphs": ["아래 표는 설비별 점검 주기와 담당을 정리한 것이다."]},
    ],
    "table": {
        "header": ["설비 (Equipment)", "점검 주기", "담당", "비고"],
        "rows": [
            ["냉각수 순환 펌프 P-201", "매주", "교대 감독자", "진동 7.1 mm/s 초과 시 정지"],
            ["Plate heat exchanger E-310", "분기", "Maintenance planner", "Gasket replacement every 2 years"],
            ["냉각탑 송풍기 F-115", "매월", "설비 기사", "벨트 장력 점검"],
            ["Water treatment dosing skid", "Weekly", "Chemist", "pH 7.8–8.4 유지"],
        ],
    },
    "after": [
        "4. 기록과 보관: 점검 기록은 3년간 보관한다. 전자 기록이 원본이며 종이 기록은 스캔한 뒤 폐기한다.",
        "Appendix A lists the torque values for flange bolts: M16 at 120 N·m and M20 at 230 N·m, tightened in a star pattern.",
    ],
}

with open(os.path.join(out, "source.json"), "w", encoding="utf-8") as fh:
    json.dump(doc, fh, ensure_ascii=False, indent=2)

# ---- HTML (Chromium 인쇄 · PyMuPDF Story 공통) ----
def to_html(font_css: str) -> str:
    parts = [f"<html><head><meta charset='utf-8'><title>{html.escape(doc['title'])}</title><style>{font_css} body{{font-family:K, sans-serif;font-size:11pt}} table{{border-collapse:collapse}} td,th{{border:1px solid #444;padding:4px}}</style></head><body>"]
    parts.append(f"<h1>{html.escape(doc['title'])}</h1>")
    for section in doc["sections"]:
        parts.append(f"<h2>{html.escape(section['heading'])}</h2>")
        parts += [f"<p>{html.escape(p)}</p>" for p in section["paragraphs"]]
    parts.append("<table><tr>" + "".join(f"<th>{html.escape(c)}</th>" for c in doc["table"]["header"]) + "</tr>")
    for row in doc["table"]["rows"]:
        parts.append("<tr>" + "".join(f"<td>{html.escape(c)}</td>" for c in row) + "</tr>")
    parts.append("</table>")
    parts += [f"<p>{html.escape(p)}</p>" for p in doc["after"]]
    parts.append("</body></html>")
    return "".join(parts)

with open(os.path.join(out, "sample-chromium.html"), "w", encoding="utf-8") as fh:
    fh.write(to_html("@font-face{font-family:K;src:local('Malgun Gothic');}"))

# ---- PDF (PyMuPDF Story: HTML 표를 그대로 배치, 한글 글꼴 내장) ----
import fitz  # noqa: E402

story = fitz.Story(html=to_html("@font-face{font-family:K;src:url(malgun.ttf);}"), archive=fitz.Archive("C:/Windows/Fonts"))
raw_pdf = os.path.join(out, "sample-pymupdf.raw.pdf")
writer = fitz.DocumentWriter(raw_pdf)
more = True
while more:
    device = writer.begin_page(fitz.paper_rect("a4"))
    more, _ = story.place(fitz.paper_rect("a4") + (50, 50, -50, -50))
    story.draw(device)
    writer.end_page()
writer.close()
pdf = fitz.open(raw_pdf)
pdf.set_metadata({"title": doc["title"]})
pdf.subset_fonts()  # 실제 문서처럼 쓴 글자만 내장(전체 글꼴 13MB → 수십 KB)
pdf.save(os.path.join(out, "sample-pymupdf.pdf"), garbage=4, deflate=True)
pdf.close()
os.remove(raw_pdf)

# ---- DOCX (최소 OOXML: 제목 스타일 · 문단 · 표) ----
def run(text: str) -> str:
    return f"<w:r><w:t xml:space=\"preserve\">{html.escape(text, quote=False)}</w:t></w:r>"

def para(text: str, style: str | None = None) -> str:
    ppr = f"<w:pPr><w:pStyle w:val=\"{style}\"/></w:pPr>" if style else ""
    return f"<w:p>{ppr}{run(text)}</w:p>"

body = [para(doc["title"], "Title")]
for section in doc["sections"]:
    body.append(para(section["heading"], "Heading1"))
    body += [para(p) for p in section["paragraphs"]]
cell = lambda text: f"<w:tc><w:tcPr><w:tcW w:w=\"2400\" w:type=\"dxa\"/></w:tcPr>{para(text)}</w:tc>"
rows = "".join("<w:tr>" + "".join(cell(c) for c in row) + "</w:tr>" for row in [doc["table"]["header"], *doc["table"]["rows"]])
body.append(f"<w:tbl><w:tblPr><w:tblStyle w:val=\"TableGrid\"/><w:tblW w:w=\"0\" w:type=\"auto\"/></w:tblPr><w:tblGrid>{'<w:gridCol w:w=\"2400\"/>' * 4}</w:tblGrid>{rows}</w:tbl>")
body += [para(p) for p in doc["after"]]
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
document = f"<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:document xmlns:w=\"{W}\"><w:body>{''.join(body)}<w:sectPr/></w:body></w:document>"
styles = (f"<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:styles xmlns:w=\"{W}\">"
          "<w:style w:type=\"paragraph\" w:styleId=\"Title\"><w:name w:val=\"Title\"/></w:style>"
          "<w:style w:type=\"paragraph\" w:styleId=\"Heading1\"><w:name w:val=\"heading 1\"/><w:pPr><w:outlineLvl w:val=\"0\"/></w:pPr></w:style>"
          "<w:style w:type=\"table\" w:styleId=\"TableGrid\"><w:name w:val=\"Table Grid\"/></w:style></w:styles>")
content_types = ("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">"
                 "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/>"
                 "<Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/>"
                 "<Override PartName=\"/word/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml\"/>"
                 "<Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/></Types>")
rels = ("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
        "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/>"
        "<Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties\" Target=\"docProps/core.xml\"/></Relationships>")
doc_rels = ("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
            "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/></Relationships>")
core = ("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\">"
        f"<dc:title>{html.escape(doc['title'], quote=False)}</dc:title></cp:coreProperties>")
with zipfile.ZipFile(os.path.join(out, "sample.docx"), "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("[Content_Types].xml", content_types)
    z.writestr("_rels/.rels", rels)
    z.writestr("word/document.xml", document)
    z.writestr("word/_rels/document.xml.rels", doc_rels)
    z.writestr("word/styles.xml", styles)
    z.writestr("docProps/core.xml", core)
print(json.dumps({"out": out, "files": sorted(os.listdir(out))}, ensure_ascii=False))
