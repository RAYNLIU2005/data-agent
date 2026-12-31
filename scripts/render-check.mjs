import { pythonImage } from '../packages/presentation/render.mjs';
import { plot } from '../adapters/feishu/renderer/report-chart.js';
import { rendererPython } from '../packages/presentation/python.js';
import assert from 'node:assert/strict';
import { isAbsolute } from 'node:path';
if(!isAbsolute(rendererPython()))throw Error('Use an absolute Python path');
const values=[41,23,10,9,6,4,3,1,1];
const labels=values.map((_,i)=>'Form '+(i+1));
const bars=await pythonImage({type:'bar',title:'表单提交量',xLabel:'表单',yLabel:'提交量',unit:'次',
  points:values.map((y,i)=>({x:labels[i],y}))},{font:process.env.DSH_PRESENTATION_FONT});
const ring=await plot({type:'pie',title:'Form submissions',labels,values,unit:'events'});
for(const [name,png] of [['Pillow',bars],['Matplotlib',ring]]){
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal(png.subarray(-8,-4).toString(),'IEND');
  assert.ok(png.readUInt32BE(16)>300&&png.readUInt32BE(20)>200);
  console.log(name,'PNG',png.readUInt32BE(16),'x',png.readUInt32BE(20),png.length,'bytes');
}
