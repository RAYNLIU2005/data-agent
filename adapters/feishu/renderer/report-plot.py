"""Trusted static renderer: stdin JSON → stdout PNG. No model code, URL, or input file."""
import io, json, sys, textwrap
from decimal import Decimal
import matplotlib
matplotlib.use('Agg')
from matplotlib import pyplot as plt, font_manager, ticker
from pathlib import Path
spec=json.load(sys.stdin)
for f in ['/System/Library/Fonts/PingFang.ttc','/System/Library/Fonts/STHeiti Medium.ttc']:
    if Path(f).is_file():
        font_manager.fontManager.addfont(f); plt.rcParams['font.family']=[font_manager.FontProperties(fname=f).get_name(),'DejaVu Sans']; break
plt.rcParams.update({'axes.unicode_minus':False,'text.parse_math':False,'font.size':12,'axes.axisbelow':True,'figure.facecolor':'#ffffff','axes.facecolor':'#ffffff'})
labels=spec['labels']; vals=spec['values']; n=len(vals); line=spec['type']=='line'; color='#246A84'; accent='#CC663E'; ink='#203647'
wrap=lambda s,w:'\n'.join(textwrap.wrap(s,width=w,break_long_words=True,break_on_hyphens=False))
label_lines=max((len(wrap(v,28).splitlines()) for v in labels),default=1)
fig,ax=plt.subplots(figsize=(11.5,max(4.6,(n*max(.54,.25*label_lines+.28)+2) if not line else 5.1)),layout='constrained'); x=list(range(n)); ax.set_title(wrap(spec['title'],28),loc='left',fontsize=20,color=ink,pad=19,fontweight='bold'); ax.spines[:].set_visible(False); ax.tick_params(length=0,pad=7,colors=ink)
fmt=lambda v:format(v,',.5g'); unit=spec['unit']
# A precise query value may be rounded for axis ticks, but never in a data label.
value_label=lambda v:format(Decimal(str(v)), ',f').rstrip('0').rstrip('.') if not float(v).is_integer() else format(int(v),',d')
if spec['type']=='pie':
    if any(v<0 for v in vals) or not any(vals): raise ValueError('invalid composition')
    wedges,_=ax.pie(vals,wedgeprops={'width':.48,'edgecolor':'white'},startangle=90,counterclock=False)
    ax.legend(wedges,[f'{label}  {value_label(v)} {unit}' for label,v in zip(labels,vals)],loc='center left',bbox_to_anchor=(1,.5),frameon=False)
    ax.set_aspect('equal')
elif line:
    ax.plot(x,vals,color=color,marker='o',linewidth=2.8,markersize=6); ax.scatter([x[-1]],[vals[-1]],color=accent,s=60,zorder=4); step=max(1,(n+5)//6); ticks=sorted(set(x[::step]+[x[-1]])); ax.set_xticks(ticks,[wrap(labels[i],8) for i in ticks]);ax.set_ylabel(unit);ax.grid(axis='y',color='#DFE8EB');ax.yaxis.set_major_formatter(ticker.FuncFormatter(lambda z,_:fmt(z)));ax.margins(y=.20)
else:
    bars=ax.barh(x,vals,color=[accent if i==vals.index(max(vals)) else color for i in x],height=.63);ax.set_yticks(x,[wrap(s,28) for s in labels]);ax.invert_yaxis();ax.axvline(0,linewidth=.9,color='#ADBCC3');ax.set_xlabel(unit);ax.grid(axis='x',color='#DFE8EB');ax.xaxis.set_major_formatter(ticker.FuncFormatter(lambda z,_:fmt(z)));ax.bar_label(bars,labels=[value_label(v) for v in vals],padding=4,fontsize=11,color=ink);ax.margins(x=.20)
fig.savefig(sys.stdout.buffer,format='png',dpi=145,bbox_inches='tight',pad_inches=.23);plt.close(fig)
