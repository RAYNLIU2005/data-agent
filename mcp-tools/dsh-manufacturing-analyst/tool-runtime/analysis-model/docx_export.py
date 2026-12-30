"""Trusted batch export of a validated ReportModel JSON to editable DOCX.
No macro, external link, data access or chart JSON. Charts retain their exact table.
"""
import argparse
import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from xml.etree import ElementTree as ET

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
ET.register_namespace("w", W)
def tag(s): return "{"+W+"}"+s
def add(parent, name, **attrs): return ET.SubElement(parent, tag(name), {tag(k):str(v) for k,v in attrs.items()})
def text(v): return "—" if v is None else str(v)
def paragraph(parent, value, style=None):
    p=add(parent,"p")
    if style: add(add(p,"pPr"),"pStyle",val=style)
    t=add(add(p,"r"),"t"); t.text=text(value); t.set("{http://www.w3.org/XML/1998/namespace}space","preserve")
    return p
def table(parent, cols, rows):
    tbl=add(parent,"tbl"); add(add(tbl,"tblPr"),"tblStyle",val="TableGrid")
    for index,row in enumerate([cols]+rows):
        tr=add(tbl,"tr")
        if index==0: add(add(tr,"trPr"),"tblHeader")
        for value in row: paragraph(add(tr,"tc"),value)
def export(r, path):
    if r.get("type")!="ReportModel" or r.get("schema_version")!="1.0.0" or not isinstance(r.get("components"),list): raise ValueError("ReportModel required")
    root=ET.Element(tag("document")); body=add(root,"body")
    paragraph(body,r["title"],"Title")
    titles={"scope":"统计范围与口径","kpis":"核心指标","calculations":"计算依据","findings":"业务发现","insights":"候选洞察与行动","semantics":"业务语义","evidence":"证据与来源","limitations":"限制与复核"}
    cover=lambda c:"完整返回结果（不代表源端全量）" if c=="complete_returned_result" else "返回完整性未确认"
    for c in r["components"]:
        t=c["type"]
        if t in titles: paragraph(body,titles[t],"Heading1")
        if t=="answer": paragraph(body,c["text"])
        elif t=="scope":
            labels={"subject":"对象","objective":"目的","period":"期间","grain":"粒度","definition":"口径","source_note":"来源说明（Agent 陈述）","time_window":"明确时间边界","dimensions":"分析维度","filters":"筛选范围"}
            for key,val in c["scope"].items():
                if key=="time_window": val=val["start"]+" 至 "+val["end_exclusive"]+"（末端不含；"+val["timezone"]+"）"
                elif isinstance(val,list): val="、".join(val)
                paragraph(body,labels.get(key,key)+"："+text(val))
        elif t=="chart": continue
        elif t=="table":
            paragraph(body,c["title"],"Heading1")
            paragraph(body,cover(c["coverage"])+" · "+c["dataset_id"]+" / "+c["evidence_id"])
            if c["rows"]: table(body,[x["label"]+("（"+x["unit"]+"）" if x.get("unit") else "") for x in c["columns"]],c["rows"])
            else: paragraph(body,"查询返回无记录；不等同于业务为零。")
        elif t=="kpis":
            for x in c["items"]: paragraph(body,f'{x["label"]}：{text(x["value"])} {x["unit"]}（依据 {x.get("cell",x.get("calculation"))}；{x.get("source_status")}）')
        elif t=="calculations":
            for x in c["items"]: paragraph(body,f'{x["label"]}：{text(x["value"])} {x["unit"]}（{x["operation"]}；{x["operands"]}；保留 {x["decimals"]} 位小数）')
        elif t=="findings":
            for x in c["items"]: paragraph(body,f'{x["id"]} · {x["status"]}：{x["text"]}（依据 {", ".join(x["refs"])}；Agent 陈述）')
        elif t=="insights":
            for x in c["items"]:
                paragraph(body,x["title"]+"（候选洞察）","Heading2")
                paragraph(body,"相关发现："+", ".join(x["finding_ids"]))
                paragraph(body,x["interpretation"]["status"]+"："+x["interpretation"]["text"])
                if x.get("impact"): paragraph(body,"可能影响："+x["impact"])
                if x.get("recommendation"):
                    y=x["recommendation"];paragraph(body,"建议："+y["action"]+"；条件："+y["conditions"]+"；验证："+y["validation"])
        elif t=="semantics":
            for x in c["items"]: paragraph(body,x["node_id"]+" · "+x["ontology_version"]+" / "+x.get("ontology_revision","未确认扩展版本")+" · "+x.get("role","related")+"（本体声明 "+x["evidence_id"]+" / "+x.get("ontology_evidence_status","未标注证据状态")+" / "+x.get("ontology_approval_status","未标注审批状态")+"）")
        elif t=="evidence":
            if not c["items"]: paragraph(body,"本次无可引用证据。")
            for x in c["items"]: paragraph(body," · ".join(x[k] for k in ["id","tool","execution_status","resource","request_id","observed_at","ontology_version","ontology_revision"] if x.get(k)))
        elif t=="limitations":
            for x in c["items"]: paragraph(body,x)
        else: raise ValueError("unsupported component")
    sect=add(body,"sectPr");add(sect,"pgSz",w=11906,h=16838);add(sect,"pgMar",top=1440,right=1200,bottom=1440,left=1200)
    styles=ET.Element(tag("styles"))
    for name,size,color in [("Normal",22,"263244"),("Title",42,"203F66"),("Heading1",30,"203F66"),("Heading2",26,"203F66")]:
        st=add(styles,"style",type="paragraph",styleId=name);add(st,"name",val=name)
        rp=add(st,"rPr");add(rp,"sz",val=size);add(rp,"color",val=color)
        if name!="Normal": add(rp,"b")
    st=add(styles,"style",type="table",styleId="TableGrid");add(st,"name",val="TableGrid")
    borders=add(add(st,"tblPr"),"tblBorders")
    for side in ("top","left","bottom","right","insideH","insideV"): add(borders,side,val="single",sz=4,color="CCD7E1")
    content_types='<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'
    rels='<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
    docrels='<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'
    with ZipFile(path,"x",ZIP_DEFLATED) as z:
        for name,content in (("[Content_Types].xml",content_types),("_rels/.rels",rels),("word/_rels/document.xml.rels",docrels),("word/document.xml",ET.tostring(root,encoding="utf-8",xml_declaration=True)),("word/styles.xml",ET.tostring(styles,encoding="utf-8",xml_declaration=True))): z.writestr(name,content)
if __name__=="__main__":
    p=argparse.ArgumentParser(__doc__);p.add_argument("model",type=Path);p.add_argument("output",type=Path);args=p.parse_args()
    export(json.loads(args.model.read_text(encoding="utf-8")),args.output)
