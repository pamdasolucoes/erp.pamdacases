import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {collectionPrintImage,type CollectionPrintData} from '../services/collectionPrint';
import {formatMoney} from '../services/salePricing';

export function CollectionPrintModal({data,onClose}:{data:CollectionPrintData;onClose():void}){
 const panel=useRef<HTMLElement>(null);
 const [image,setImage]=useState<{url:string;blob:Blob}|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState('');
 useEffect(()=>{let alive=true;let url='';void collectionPrintImage(data).then(blob=>{if(!alive)return;url=URL.createObjectURL(blob);setImage({url,blob});}).catch(e=>{if(alive)setError(e.message);});return()=>{alive=false;if(url)URL.revokeObjectURL(url);};},[data]);
 useEffect(()=>{const focused=document.activeElement as HTMLElement|null;const key=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();if(e.key==='Tab'){const elements=[...panel.current!.querySelectorAll<HTMLElement>('button:not(:disabled),a[href]')];const first=elements[0],last=elements.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}};const overflow=document.body.style.overflow;document.body.style.overflow='hidden';window.addEventListener('keydown',key);return()=>{document.body.style.overflow=overflow;window.removeEventListener('keydown',key);focused?.focus();};},[onClose]);
 async function copy(){if(!image)return;try{await navigator.clipboard.write([new ClipboardItem({'image/png':image.blob})]);setNotice('Imagem copiada. Cole na conversa do cliente.');setError('');}catch{setError('Não foi possível copiar neste navegador. Use Baixar imagem PNG.');}}
 return createPortal(<div className="fixed inset-0 z-[70] bg-slate-900/60 p-3 grid place-items-center"><section ref={panel} role="dialog" aria-modal="true" aria-label="Print para cobrança" className="w-full max-w-lg max-h-[94vh] overflow-y-auto rounded-2xl bg-white p-4 space-y-3">
  <header className="flex items-center justify-between gap-3"><h2 className="text-lg font-bold">Print para cobrança</h2><button autoFocus type="button" onClick={onClose} className="rounded-lg border px-3 py-2">Fechar print</button></header>
  <p className="text-sm">{data.customer} · {data.orders.length} pedido(s) · <strong>{formatMoney(data.total)}</strong></p>
  {error&&<p role="alert" className="text-rose-800">{error}</p>}{notice&&<p role="status" className="text-emerald-800">{notice}</p>}
  {image?<><div className="flex flex-wrap gap-3"><a className="rounded-lg bg-emerald-700 px-4 py-2 text-white font-bold" href={image.url} download={`cobranca-${data.code.replace(/[^a-z0-9-]/gi,'')||'cliente'}-${data.orders[0].number}.png`}>Baixar imagem PNG</a>{typeof ClipboardItem!=='undefined'&&typeof navigator.clipboard?.write==='function'&&<button type="button" className="rounded-lg border px-4 py-2" onClick={()=>void copy()}>Copiar imagem</button>}</div><img src={image.url} alt={`Cobrança de ${data.customer}, pedidos ${data.orders.map(o=>o.number).join(', ')}`} className="block w-full h-auto rounded-xl border"/></>:!error&&<p role="status">Preparando imagem…</p>}
 </section></div>,document.body);
}
