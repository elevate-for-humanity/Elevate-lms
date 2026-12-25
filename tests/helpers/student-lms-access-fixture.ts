// Synthetic Auth + PostgREST responses for the ordinary CI suite.
// Real SDK requests exercise the same pagination/filter/count contract.
// No network, actual credentials, or real records may be used.
export function createStudentAccessFixtureFetch(): typeof fetch {
  const origin = 'https://student-lms-fixture.invalid';
  const id = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12,'0')}`;
  const users = Array.from({length: 205}, (_,i) => ({id:id(i+1), deleted_at:i===204?'2026-01-01':null}));
  const profiles = users.filter(u=>!u.deleted_at).map(u=>({id:u.id,role:'student'}));
  const grant = '2026-01-01T00:00:00Z';
  const rows = Array.from({length: 205}, (_,i)=>({
    id:id(i+1), status:i%7===1?'suspended':i%7===2?'withdrawn':'active',
    enrollment_state:i%2===0?'enrolled':'active',
    access_status:i%7===3?'blocked':'active',
    access_granted_at:i%7===4?null:grant,
    paused_at:i%7===5?grant:null, revoked_at:null, suspended_at:null,
    cancelled_at:null, refunded_at:i%7===6?grant:null,
  }));
  const json = (body: unknown, headers: Record<string,string>={}) =>
    new Response(JSON.stringify(body),{headers:{'content-type':'application/json',...headers}});
  const csv = (value: string | null) => {
    if(!value?.startsWith('in.(')||!value.endsWith(')'))throw Error('Fixture expected an in filter');
    return value.slice(4,-1).split(',').map(v=>v.replace(/^"|"$/g,''));
  };
  return async (input,init) => {
    const url=new URL(input instanceof Request?input.url:String(input));
    if(url.origin!==origin)throw Error('Unexpected fixture origin; real network denied');
    const method=(init?.method??(input instanceof Request?input.method:'GET')).toUpperCase();
    const p=url.searchParams;
    if(url.pathname==='/auth/v1/admin/users'&&method==='GET'){
      const page=Number(p.get('page')),size=Number(p.get('per_page'));
      if(!Number.isInteger(page)||page<1||size!==100)throw Error('Invalid auth pagination');
      const last=Math.ceil(users.length/size);
      const link=[...(page<last?[`<${origin}/auth/v1/admin/users?page=${page+1}>; rel="next"`]:[]),`<${origin}/auth/v1/admin/users?page=${last}>; rel="last"`].join(',');
      return json({users:users.slice((page-1)*size,page*size),aud:'authenticated'},{'x-total-count':String(users.length),link});
    }
    if(url.pathname==='/rest/v1/profiles'&&method==='HEAD'){
      const count=p.has('id')?profiles.filter(row=>csv(p.get('id')).includes(row.id)).length:p.get('role')==='is.null'?profiles.filter(row=>row.role===null).length:-1;
      if(count<0)throw Error('Unexpected profile query');
      return new Response(null,{headers:{'content-range':`*/${count}`}});
    }
    if(url.pathname==='/rest/v1/program_enrollments'&&['HEAD','GET'].includes(method)){
      let selected=rows.filter(row=>csv(p.get('enrollment_state')).includes(row.enrollment_state));
      if(p.get('access_granted_at')==='is.null')selected=selected.filter(row=>!row.access_granted_at);
      if(method==='HEAD')return new Response(null,{headers:{'content-range':`*/${selected.length}`}});
      const offset=Number(p.get('offset')||0),limit=Number(p.get('limit')||selected.length);
      if(p.has('offset')&&p.get('order')!=='id.asc')throw Error('Missing stable enrollment ordering');
      return json(selected.slice(offset,offset+limit),{'content-range':`*/${selected.length}`});
    }
    throw Error('Unexpected fixture method or endpoint');
  };
}
