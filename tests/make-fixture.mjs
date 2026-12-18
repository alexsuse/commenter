import { PDFDocument, StandardFonts, PDFName, PDFString, PDFArray } from 'pdf-lib';
import fs from 'fs';
const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.TimesRoman);
const size = 11, lead = 14, left = 72;
const para = [
  'The quick brown fox jumps over the lazy dog, again and again.',
  'Reviewers often highlight a phrase and attach a short remark',
  'that explains the problem; collecting these by hand is tedious',
  'and error-prone, especially in long manuscripts with many com-',
  'ments spread over dozens of pages and several reviewers.',
  'A simple tool should therefore extract every comment together',
  'with its page, line number and the highlighted passage itself.',
];
function hl(page, quads, contents, author, subtype='Highlight') {
  const flat = [];
  let minX=1e9,minY=1e9,maxX=-1e9,maxY=-1e9;
  for (const [x0,y0,x1,y1] of quads) { flat.push(x0,y1,x1,y1,x0,y0,x1,y0); minX=Math.min(minX,x0);minY=Math.min(minY,y0);maxX=Math.max(maxX,x1);maxY=Math.max(maxY,y1); }
  const d = { Type:'Annot', Subtype:subtype, Rect:[minX,minY,maxX,maxY], QuadPoints:flat, C:[1,1,0], M: PDFString.of('D:20261201103000Z') };
  if (contents) d.Contents = PDFString.of(contents);
  if (author) d.T = PDFString.of(author);
  const ref = doc.context.register(doc.context.obj(d));
  addAnnot(page, ref); return ref;
}
function addAnnot(page, ref){ let arr = page.node.lookup(PDFName.of('Annots')); if(!arr){ arr = doc.context.obj([]); page.node.set(PDFName.of('Annots'), arr);} arr.push(ref); }
function span(lineIdx, text, from, to, y0top, numbered=true) {
  const y = y0top - lineIdx*lead;
  const x0 = left + font.widthOfTextAtSize(text.slice(0, from), size);
  const x1 = left + font.widthOfTextAtSize(text.slice(0, to), size);
  return [x0-0.5, y-3, x1+0.5, y+9];
}
// Page 1: numbered lines starting at 1
const p1 = doc.addPage([612,792]); const top1 = 700;
para.forEach((t,i)=>{ const y=top1-i*lead; p1.drawText(t,{x:left,y,size,font}); const n=String(i+1); p1.drawText(n,{x:left-12-font.widthOfTextAtSize(n,9),y,size:9,font}); });
p1.drawText('1',{x:300,y:40,size:10,font}); // page number in footer
const L=para;
const a1 = hl(p1,[span(0,L[0],L[0].indexOf('brown'),L[0].indexOf('brown')+'brown fox'.length,top1)],'Should be "red fox"?','Reviewer 1');
// multi-line hyphenated highlight lines 4-5: "many com-" + "ments spread"
hl(p1,[span(3,L[3],L[3].indexOf('many'),L[3].length,top1), span(4,L[4],0,'ments spread'.length,top1)],'Rephrase.\nToo long.','Reviewer 2');
// partial word highlight with no comment: "edious" of tedious? use whole word "tedious"
hl(p1,[span(2,L[2],L[2].indexOf('tedious'),L[2].indexOf('tedious')+7,top1)],'','Reviewer 1');
// sticky note near line 6
const note = doc.context.register(doc.context.obj({Type:'Annot',Subtype:'Text',Rect:[520,top1-5*lead-10,540,top1-5*lead+10],Contents:PDFString.of('General: add a figure here.'),T:PDFString.of('Reviewer 2')}));
addAnnot(p1,note);
// reply to first highlight
const reply = doc.context.register(doc.context.obj({Type:'Annot',Subtype:'Text',Rect:[0,0,10,10],Contents:PDFString.of('Agreed, fix it.'),T:PDFString.of('Author'),IRT:a1}));
addAnnot(p1,reply);
// Page 2: no printed numbers, numbering continues 8.. printed? none
const p2 = doc.addPage([612,792]);
para.slice(0,4).forEach((t,i)=>p2.drawText(t,{x:left,y:top1-i*lead,size,font}));
hl(p2,[span(1,L[1],L[1].indexOf('short remark'),L[1].indexOf('short remark')+12,top1)],'Underlined bit, "quoted", with comma','Reviewer 3','Underline');
fs.writeFileSync(new URL('./fixture.pdf', import.meta.url), await doc.save());
console.log('ok');
