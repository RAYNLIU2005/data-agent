"""Trusted Pillow renderer. Input is JSON on stdin and output is PNG on stdout."""
import glob
import json
import math
import os
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

INK = '#203647'
ACCENT = '#246a84'
HIGHLIGHT = '#bd543b'
GRID = '#dfebef'


def load_font(size, labels):
    configured = os.environ.get('DSH_PRESENTATION_FONT')
    choices = [configured] if configured else [
        *glob.glob('/System/Library/AssetsV2/*Font*/*.asset/AssetData/PingFang.ttc'),
        '/System/Library/Fonts/STHeiti Medium.ttc',
        '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
        '/usr/share/fonts/truetype/noto/NotoSansSC-Regular.ttf',
    ]
    required = {c for s in labels for c in s if not c.isspace()}
    for candidate in choices:
        if not candidate or not Path(candidate).is_file():
            continue
        try:
            font = ImageFont.truetype(candidate, size)
            missing = bytes(font.getmask('\u0378'))
            if all(bytes(font.getmask(c)) != missing and font.getmask(c).getbbox() for c in required):
                return font
        except OSError:
            continue
    raise ValueError('FONT_GLYPH_MISSING')


def num(value, unit=''):
    return f'{value:,.5g}' + ('%' if unit == '%' else f' {unit}' if unit else '')


def wrap(draw, value, font, limit):
    rows, line = [], ''
    for c in value:
        if line and draw.textlength(line + c, font=font) > limit:
            rows.append(line)
            line = ''
        line += c
    return '\n'.join(rows + [line])


def arrow(draw, start, end, directed):
    draw.line((*start, *end), fill=ACCENT, width=3)
    if directed:
        dx, dy = end[0] - start[0], end[1] - start[1]
        a = math.atan2(dy, dx)
        draw.polygon([end, *[(end[0]-14*math.cos(a+delta), end[1]-14*math.sin(a+delta)) for delta in (-.45,.45)]], fill=ACCENT)


def render_graph(spec):
    nodes, edges = spec['nodes'], spec['edges']
    if not 1 <= len(nodes) <= 12 or not 1 <= len(edges) <= 16:
        raise ValueError('GRAPH_SIZE')
    names = {node['id']:node['label'] for node in nodes}
    if len(names) != len(nodes) or any(e['source'] not in names or e['target'] not in names for e in edges):
        raise ValueError('GRAPH_REFERENCES')
    texts = [spec['title'], *names.values(), *[f"{e['label']} {e.get('cardinality','')}" for e in edges]]
    title, font, label = (load_font(s,texts) for s in (38,25,22))
    image = Image.new('RGB',(1100,105+112*len(edges)),'white')
    draw=ImageDraw.Draw(image)
    draw.text((40,28),spec['title'],font=title,fill=INK)
    for i, edge in enumerate(edges):
        y=96+i*112
        for left, name in ((43,names[edge['source']]),(765,names[edge['target']])):
            text=wrap(draw,name,font,270)
            if text.count('\n')>2:
                raise ValueError('GRAPH_LABEL_TOO_LONG')
            draw.rounded_rectangle((left,y+1,left+291,y+94),radius=10,fill=GRID,outline=ACCENT,width=2)
            draw.multiline_text((left+145,y+48),text,font=font,fill=INK,anchor='mm',align='center')
        arrow(draw,(345,y+66),(752,y+66),edge['direction']!='undirected')
        edge_label=wrap(draw,texts[len(names)+1+i],label,390)
        if edge_label.count('\n')>1:
            raise ValueError('GRAPH_LABEL_TOO_LONG')
        draw.multiline_text((550,y+5),edge_label,font=label,fill=INK,anchor='mt',align='center')
    return image


def render_process(spec):
    nodes, edges = spec['nodes'], spec['edges']
    if not 2 <= len(nodes) <= 7 or len(edges) != len(nodes)-1:
        return render_graph(spec)
    key_to_node = {node['id']:node['label'] for node in nodes}
    successor = {edge['source']:edge for edge in edges}
    roots = set(key_to_node) - {edge['target'] for edge in edges}
    if len(successor)!=len(edges) or len(roots)!=1:
        return render_graph(spec)
    stages=[]
    current=roots.pop()
    while current in key_to_node and current not in stages:
        stages.append(current)
        current=successor.get(current,{}).get('target')
    if len(stages)!=len(nodes) or current is not None:
        return render_graph(spec)
    texts=[spec['title'],*key_to_node.values(),*[edge['label'] for edge in edges]]
    title, font, label=(load_font(size,texts) for size in (38,27,22))
    canvas=Image.new('RGB',(1020,125+131*len(stages)),'white')
    draw=ImageDraw.Draw(canvas)
    draw.text((42,31),spec['title'],font=title,fill=INK)
    for i, stage in enumerate(stages):
        y=105+i*131
        name=wrap(draw,key_to_node[stage],font,690)
        if name.count('\n')>1:
            raise ValueError('GRAPH_LABEL_TOO_LONG')
        draw.rounded_rectangle((145,y,873,y+78),radius=13,fill=GRID,outline=ACCENT,width=2)
        draw.multiline_text((509,y+39),name,font=font,fill=INK,anchor='mm',align='center')
        if i<len(stages)-1:
            arrow(draw,(509,y+84),(509,y+125),True)
            relation=successor[stage]['label']
            if draw.textlength(relation,font=label)>370:
                raise ValueError('GRAPH_LABEL_TOO_LONG')
            draw.text((530,y+90),relation,font=label,fill=INK)
    return canvas


def render_chart(spec):
    points=spec['points']
    if not 2<=len(points)<=24 or not all(math.isfinite(point['y']) for point in points):
        raise ValueError('CHART_SIZE')
    unit=spec.get('unit','')
    xlabel,ylabel=spec['xLabel'],spec['yLabel']
    title=spec['title']
    values=[p['y'] for p in points]
    labels=[str(p['x']) for p in points]
    texts=[title,xlabel,ylabel,unit,'频数','0%-1.23',*labels,*[num(v,unit) for v in values]]
    tf,font,small=(load_font(size,texts) for size in (38,25,20))
    kind=spec['type']
    height=max(360,185+55*len(points)) if kind=='bar' else 650
    im=Image.new('RGB',(1050,height),'white')
    draw=ImageDraw.Draw(im)
    draw.text((38,27),title,font=tf,fill=INK)
    draw.text((38,88),f'{ylabel}  {unit}',font=font,fill=ACCENT)
    if kind=='bar':
        low,high=min(0,min(values)),max(0,max(values))
        x=lambda value: 270+int(620*(value-low)/(high-low or 1))
        draw.line((x(0),137,x(0),height-42),fill=INK,width=2)
        draw.text((40,height-29),xlabel,font=small,fill=INK)
        for i, (tag,value) in enumerate(zip(labels,values)):
            y=145+i*55
            tag_lines=wrap(draw,tag,small,221)
            if tag_lines.count('\n')>1:
                raise ValueError('CHART_LABEL_TOO_LONG')
            draw.multiline_text((35,y-4 if '\n' in tag_lines else y+2),tag_lines,font=small,fill=INK,spacing=1)
            draw.rectangle((min(x(0),x(value)),y,max(x(0),x(value)),y+29),fill=HIGHLIGHT if value<0 else ACCENT)
            draw.text((900,y+2),num(value,unit),font=small,fill=INK)
    elif kind=='distribution':
        low,high=min(values),max(values)
        span=(high-low)/6 or 1
        counts=[0]*6
        for v in values:
            counts[min(5,int((v-low)/span))]+=1
        draw.text((45,140),'频数',font=small,fill=INK)
        for i,count in enumerate(counts):
            left=95+i*142
            top=530-int(330*count/max(counts))
            draw.rectangle((left,top,left+100,530),fill=ACCENT)
            draw.text((left+30,top-28),str(count),font=small,fill=INK)
            draw.text((left,545),num(low+span*i,unit),font=small,fill=INK)
    elif kind in ('line','area','scatter'):
        xvals = [float(p['x']) for p in points] if kind=='scatter' else list(range(len(points)))
        ymin,ymax=min(0,min(values)),max(0,max(values))
        coords=[(120+int(805*(x-min(xvals))/(max(xvals)-min(xvals) or 1)),520-int(375*(v-ymin)/(ymax-ymin or 1))) for x,v in zip(xvals,values)]
        for i in range(5):
            y=520-i*94
            draw.line((116,y,960,y),fill=GRID,width=2)
            draw.text((24,y-10),num(ymin+(ymax-ymin)*i/4,unit),font=small,fill=INK)
        if kind=='area':
            draw.polygon([*coords,(coords[-1][0],520),(coords[0][0],520)],fill=GRID)
        if kind!='scatter':
            draw.line(coords,fill=ACCENT,width=4)
        for i, (x,y) in enumerate(coords):
            draw.ellipse((x-5,y-5,x+5,y+5),fill=HIGHLIGHT)
            if i%max(1,math.ceil(len(points)/6))==0 or i==len(points)-1:
                draw.text((x,539),wrap(draw,labels[i],small,120).split('\n')[0],font=small,fill=INK,anchor='mt')
        draw.text((525,590),xlabel,font=font,fill=INK,anchor='mt')
    elif kind=='pie':
        if any(v<0 for v in values) or not sum(values)>0:
            raise ValueError('INVALID_SHARE')
        colors=['#246a84','#bd543b','#82a9b2','#cc8b39','#685098','#68874e']
        angle=-90
        for idx,(tag,v) in enumerate(zip(labels,values)):
            end=angle+360*v/sum(values)
            color=colors[idx%len(colors)]
            draw.pieslice((60,158,505,603),angle,end,fill=color)
            draw.rectangle((570,178+62*idx,597,205+62*idx),fill=color)
            draw.text((620,174+62*idx),f'{tag}  {num(v,unit)}',font=small,fill=INK)
            angle=end
        draw.ellipse((207,305,358,456),fill='white')
    else:
        raise ValueError('UNSUPPORTED_IMAGE_TYPE')
    return im


def main():
    spec=json.load(sys.stdin)
    renderer={'process':render_process,'relations':render_graph}.get(spec['type'],render_chart)
    renderer(spec).save(sys.stdout.buffer,'PNG',optimize=True)


if __name__=='__main__':
    try:
        main()
    except (ValueError, KeyError, TypeError) as error:
        print('FONT_GLYPH_MISSING' if str(error)=='FONT_GLYPH_MISSING' else 'INVALID_VISUAL_INPUT',file=sys.stderr)
        sys.exit(2)
