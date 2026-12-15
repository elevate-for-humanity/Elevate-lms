'use client';
import {useState} from 'react';
import {BARBER_HANDBOOK, COSMETOLOGY_HANDBOOK, ESTHETICIAN_HANDBOOK, NAIL_TECH_HANDBOOK} from '@/lib/apprenticeship/handbook-content';
import {getLmsUrl} from '@/lib/utils/siteUrl';

const books=[BARBER_HANDBOOK,COSMETOLOGY_HANDBOOK,ESTHETICIAN_HANDBOOK,NAIL_TECH_HANDBOOK];

export default function HandbookPage() {
  const [book,setBook]=useState(books[0]);
  const [query,setQuery]=useState('');
  const visible=book.sections.filter(section=>(section.title+' '+section.content).toLowerCase().includes(query.trim().toLowerCase()));
  return <main className="mx-auto max-w-4xl px-6 py-12">
    <h1 className="text-3xl font-bold">{book.programName} handbook</h1>
    <p className="mt-2">Version {book.version} · Effective {book.effectiveDate}</p>
    <div className="my-6 flex flex-wrap gap-4 print:hidden">
      <select aria-label="Program" className="rounded border p-3" value={book.programSlug} onChange={e=>{
        setBook(books.find(b=>b.programSlug===e.target.value) ?? books[0]);setQuery('');
      }}>{books.map(b=><option key={b.programSlug} value={b.programSlug}>{b.programName}</option>)}</select>
      <input className="rounded border p-3" type="search" value={query} aria-label="Search handbook" placeholder="Search handbook" onChange={e=>setQuery(e.target.value)}/>
      <button type="button" className="rounded bg-brand-blue-700 px-5 py-3 text-white" onClick={()=>window.print()}>Print or save full handbook as PDF</button>
      <a className="underline" href={getLmsUrl()+'/apprentice/handbook'}>Acknowledge your enrolled program handbook</a>
    </div>
    {!visible.length && <p className="print:hidden">No matching sections.</p>}
    {book.sections.map(section=><section key={section.id} id={section.id} className={visible.includes(section)?'':'hidden print:block'}>
      <h2 className="mt-8 mb-3 text-xl font-semibold">{section.title}</h2>
      <div className="whitespace-pre-line leading-7">{section.content.replace(/\*\*/g,'').replace(/^#+ /gm,'')}</div>
      {section.acknowledgmentText && <p className="mt-3 font-semibold">{section.acknowledgmentText}</p>}
    </section>)}
  </main>;
}
