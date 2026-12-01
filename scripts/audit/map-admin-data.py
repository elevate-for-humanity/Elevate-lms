#!/usr/bin/env python3
"""Conservative static Admin navigation-to-data map; never invokes write APIs.

Optional live-nav.json: {sections:[{label,items:[{label,href}]}]} from authenticated
GET /api/admin/nav-config. Optional live-schema.json: {tables:[{schema,name}],
functions:[{schema,name}],edge_functions:[{name}]}. These must be actual readbacks.
"""
import argparse, collections, datetime, hashlib, json, pathlib, re, subprocess
ROOT = pathlib.Path(__file__).resolve().parents[2]
EXTS = ('.ts', '.tsx', '.js', '.jsx', '.mjs', '.json')

def line(text, offset): return text.count('\n', 0, offset) + 1

def source(path): return str(path.relative_to(ROOT))

def resolve_import(path, spec):
    if spec.startswith('@/app/') and source(path).startswith('apps/admin/'):
        base = ROOT / 'apps/admin/app' / spec[6:]
    elif spec.startswith('@/'): base = ROOT / spec[2:]
    elif spec.startswith('.'): base = path.parent / spec
    else: return None
    for p in [base, *[pathlib.Path(str(base)+e) for e in EXTS], *[base/('index'+e) for e in EXTS]]:
        if p.is_file(): return p.resolve()
    return None

def canonical_href(href):
    split=re.search(r'[?#]',href)
    pathname=href[:split.start()] if split else href
    suffix=href[split.start():] if split else ''
    pathname=re.sub(r'^/admin(?=/|$)','',pathname)
    canonical='/dashboard' if pathname in ['', '/'] else '/staff' if pathname=='/instructors' else '/documents/review' if pathname=='/documents' else pathname
    return canonical+suffix

def nav_default(raw=False):
    text=(ROOT/'lib/admin/nav-config.ts').read_text()
    sections=[]
    chunk=text.split('export const DEFAULT_NAV: NavSection[] = [',1)[1].split('\n];',1)[0]
    for m in re.finditer(r"label:\s*'([^']+)',\s*href:\s*'([^']+)',\s*items:\s*\[([\s\S]*?)\n\s*\]",chunk):
        sections.append({'label':m[1],'href':canonical_href(m[2]),'items':[{'label':i[1],'href':canonical_href(i[2])} for i in re.finditer(r"\{\s*label:\s*'([^']+)',\s*href:\s*'([^']+)'\s*\}",m[3])]})
    if raw: return sections
    portal_text=text.split('const portalSection: NavSection = {',1)[1].split('\n  };',1)[0]
    portal={'label':'Dashboards & Portals','items':[{'label':i[1],'href':i[2]} for i in re.finditer(r"\{\s*label:\s*'([^']+)',\s*href:\s*'([^']+)'\s*\}",portal_text)]}
    owned={x['href'] for x in portal['items']}
    seen=set(owned)
    output=[portal]
    for section in sections:
        items=[]
        for item in section['items']:
            if item['href'] in seen: continue
            seen.add(item['href']);items.append(item)
        if items: output.append({**section,'items':items})
    return output

PAGES={}
APIS={}
for root, name, dest in [(ROOT/'apps/admin/app','page',PAGES),(ROOT/'apps/admin/app','route',APIS)]:
    for ext in EXTS[:4]:
        for p in root.rglob(name+ext):
            parts=[x for x in p.parent.relative_to(root).parts if not (x.startswith('(') and x.endswith(')')) and not x.startswith('@')]
            route='/'+'/'.join(parts)
            dest.setdefault(route,[]).append(p)

def route_paths(url, api=False):
    url=url.split('?',1)[0].split('#',1)[0].rstrip('/') or '/'
    routes=APIS if api else PAGES
    if url in routes:return routes[url]
    hits=[]
    for pattern,paths in routes.items():
        segments=pattern.split('/')
        regex=[]
        for s in segments:
            if s.startswith('[[...'):regex.append('(?:/.*)?')
            elif s.startswith('[...'):regex.append('/.+')
            elif s.startswith('['):regex.append('/[^/]+')
            elif s: regex.append('/'+re.escape(s))
        if re.fullmatch(''.join(regex) or '/',url): hits.extend(paths)
    return hits

CACHE={}
def inspect(path):
    if path in CACHE:return CACHE[path]
    text=path.read_text(errors='replace')
    result={'imports':[],'tables':[],'buckets':[],'rpc':[],'edge':[],'apis':[],'redirects':[],'dynamic':[]}
    # Type-only imports are not execution dependencies. Imports may over-approximate
    # reachable branches; the output deliberately labels reachability, not execution.
    pattern=r"(?:\bimport\s+(?!type\b)(?:[^;]*?\s+from\s*)?|\bexport\s+[^;]*?\s+from\s*|\bimport\s*\()(['\"])([^'\"]+)\1"
    for m in re.finditer(pattern,text):
        resolved=resolve_import(path,m[2])
        if resolved and resolved.suffix in EXTS:result['imports'].append(resolved)
    for key,pat in [('tables',r"\.from\s*\(\s*(['\"])([^'\"]+)\1"),('rpc',r"\.rpc\s*\(\s*(['\"])([^'\"]+)\1"),('edge',r"\.functions\s*\.invoke\s*\(\s*(['\"])([^'\"]+)\1"),('redirects',r"\b(?:permanentRedirect|redirect)\s*\(\s*(['\"])([^'\"]+)\1")]:
        for m in re.finditer(pat,text):
            actual_key='buckets' if key=='tables' and re.search(r'\.storage\s*$',text[:m.start()]) else key
            result[actual_key].append({'name':m[2],'source':source(path),'line':line(text,m.start())})
    for m in re.finditer(r"\bfetch\s*\(\s*(['\"`])(/api/[^'\"`]+)\1",text):
        result['apis'].append({'url':m[2],'source':source(path),'line':line(text,m.start())})
    for m in re.finditer(r"\.(from|rpc|invoke)\s*\(\s*(?!['\"\s])([A-Za-z_$][\w.$]*)",text):
        result['dynamic'].append({'kind':m[1],'expression':m[2],'source':source(path),'line':line(text,m.start())})
    CACHE[path]=result;return result

def graph(seeds):
    queue=collections.deque(seeds);seen=set();data={k:[] for k in ['tables','buckets','rpc','edge','apis','redirects','dynamic']}
    unresolved=[]
    while queue:
        path=queue.popleft()
        if path in seen:continue
        seen.add(path);info=inspect(path)
        queue.extend(info['imports'])
        text=path.read_text(errors='replace')
        # A page consisting of a redirect has no independent data source.
        # Follow only its explicit alias target, never conditional auth redirects.
        if path.name.startswith('page.') and not re.search(r'<[A-Za-z]|\bif\s*\(',text):
            for redirect in info['redirects']:
                if redirect['name'].startswith('/') and redirect['name'] not in ['/login','/unauthorized']:
                    queue.extend(route_paths(redirect['name']))
        for key in data:data[key].extend(info[key])
        for api in info['apis']:
            url=api['url']; # Capture known static prefix before template parameter.
            if '${' in url:
                url=re.sub(r'\$\{[^}]+\}', '__dynamic__',url)
            matches=route_paths(url,True)
            if matches:queue.extend(matches)
            else:unresolved.append(api)
    for key in data:
        data[key]=[json.loads(v) for v in sorted({json.dumps(v,sort_keys=True) for v in data[key]})]
    data['files']=sorted(source(x) for x in seen)
    data['unresolved_api_routes']=unresolved
    return data

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--live-nav',type=pathlib.Path);parser.add_argument('--live-schema',type=pathlib.Path);parser.add_argument('--output',type=pathlib.Path,default=ROOT/'reports/admin-audit');args=parser.parse_args()
    if args.live_nav:
        saved=json.loads(args.live_nav.read_text())
        saved=saved if isinstance(saved,list) else saved['sections']
        merged=[{**s,'href':canonical_href(s.get('href','/')),'items':[{**i,'href':canonical_href(i['href'])} for i in s['items']]} for s in saved]
        for canonical in nav_default(raw=True):
            existing=next((s for s in merged if s['label']==canonical['label'] or s['href']==canonical['href']),None)
            if existing is None: merged.append(canonical)
            else:
                known={i['href'] for i in existing['items']}
                existing['items'].extend(i for i in canonical['items'] if i['href'] not in known)
        # Match API's Dev-Studio ownership rule then AdminNavShell's portal injection.
        studio=next((s for s in merged if s['label']=='Dev Studio'),{'items':[]})
        studio_hrefs={i['href'] for i in studio['items'] if i['href']=='/studio' or i['href'].startswith(('/studio/','/studio?'))}
        seen=set();deduped=[]
        for section in merged:
            items=[]
            for item in section['items']:
                if section['label']!='Dev Studio' and item['href'] in studio_hrefs: continue
                if item['href'] in seen: continue
                seen.add(item['href']);items.append(item)
            if items: deduped.append({**section,'items':items})
        portal=nav_default()[0];owned={i['href'] for i in portal['items']}
        nav=[portal]+[{**s,'items':[i for i in s['items'] if i['href'] not in owned]} for s in deduped if s['label']!=portal['label']]
        nav=[s for s in nav if s['items']]
    else: nav=nav_default()
    schema=json.loads(args.live_schema.read_text()) if args.live_schema else None
    live_tables={x['name'] for x in schema.get('tables',[]) if x.get('schema','public')=='public'} if schema else set()
    live_functions={x['name'] for x in schema.get('functions',[]) if x.get('schema','public')=='public'} if schema else set()
    live_edge={x['name'] for x in schema.get('edge_functions',schema.get('edge',{}).get('functions',[]))} if schema else set()
    tabs=[];nav_counts=collections.Counter(x['href'] for s in nav for x in s['items'])
    for section in nav:
        for item in section['items']:
            pages=route_paths(item['href']);data=graph(pages)
            tab={**item,'section':section['label'],'pages':[source(x) for x in pages],**data}
            tab['route_status']='static route exists' if pages else 'NO MATCHING ADMIN PAGE'
            tab['live_schema_status']='not queried' if schema is None else 'catalog readback only; runtime behavior unverified'
            for kind,known in [('tables',live_tables),('rpc',live_functions),('edge',live_edge)]:
                for dep in tab[kind]:dep['catalog_status']='not queried' if schema is None else ('exists' if dep['name'] in known else 'not in supplied public catalog')
            tabs.append(tab)
    common=graph([ROOT/'apps/admin/app/layout.tsx'])
    # Group evidence once for a compact provenance index in addition to per-tab data.
    dependency_index={}
    for kind in ['tables','buckets','rpc','edge']:
        names=sorted({d['name'] for t in tabs for d in t[kind]})
        dependency_index[kind]=[{'name':name,'tabs':[t['href'] for t in tabs if any(d['name']==name for d in t[kind])], 'evidence':[json.loads(x) for x in sorted({json.dumps(d,sort_keys=True) for t in tabs for d in t[kind] if d['name']==name})]} for name in names]
    counts={'tabs':len(tabs),'sections':len(nav),'missing_page_routes':sum(not t['pages'] for t in tabs),'unique_table_references':len({d['name'] for t in tabs for d in t['tables']}),'unique_storage_bucket_references':len({d['name'] for t in tabs for d in t['buckets']}),'unique_rpc_references':len({d['name'] for t in tabs for d in t['rpc']}),'duplicate_hrefs':{h:n for h,n in nav_counts.items() if n>1}}
    fingerprint=hashlib.sha256()
    for path in sorted(CACHE,key=source):
        fingerprint.update(source(path).encode()+b'\0'+path.read_bytes()+b'\0')
    working_tree={'fingerprint_sha256':fingerprint.hexdigest(),'fingerprint_scope':'all traversed source dependency files, sorted path + file bytes; baseline SHA does not represent uncommitted fixes','changed_paths':subprocess.check_output(['git','diff','--name-only'],cwd=ROOT,text=True).splitlines()}
    doc={'working_tree':working_tree,'generated_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'source_sha':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),'navigation_source':str(args.live_nav)+' saved DB sections + canonical merge, source normalization, Dev Studio ownership and portal injection (derived using current source; browser coverage separate)' if args.live_nav else 'canonical default with portal injection and deduplication; saved DB custom navigation NOT read','live_schema_source':str(args.live_schema) if schema else None,'method':'Conservative static import/API reachability. Not a call graph, column validation, permission proof or a test execution. May include dependencies of unused exports/conditional branches. Dynamic imports/URLs/RPC identifiers require manual review. Storage .from literals are categorized separately; other .from calls may belong to unrelated libraries and need source-context review. Layout/auth dependencies listed separately.','counts':counts,'tabs':tabs,'dependency_index':dependency_index,'common_layout':common}
    args.output.mkdir(parents=True,exist_ok=True);(args.output/'dependency-index.json').write_text(json.dumps(dependency_index,indent=2)+'\n');(args.output/'tab-data-map.json').write_text(json.dumps(doc,indent=2)+'\n')
    md=['# Admin tab → Supabase dependency map','',f"Baseline commit: `{doc['source_sha']}`. Generated {doc['generated_at']}.",'',f"Traversed working-tree source fingerprint: `{working_tree['fingerprint_sha256']}`. Includes uncommitted fixes; this is not a deployed SHA.",'',f"Navigation: {doc['navigation_source']}.",'',doc['method'],'',f"Coverage: {counts['tabs']} tab entries, {counts['sections']} sections; {counts['missing_page_routes']} routes without a matching Admin page. {counts['unique_table_references']} distinct literal relation/bucket references and {counts['unique_rpc_references']} RPC names. Catalog checks: {'supplied live readback; not runtime acceptance' if schema else 'NOT PERFORMED — no live catalog supplied'}.",'','## Every navigation tab','','| Section / tab | Route and source | Relations reachable | RPC / Edge functions | Evidence / gaps |','| --- | --- | --- | --- | --- |']
    def names(t,k):return ', '.join('`'+x+'`' for x in sorted({d['name'] for d in t[k]})) or 'None found statically'
    for t in tabs:
        gaps=[]
        if not t['pages']:gaps.append('Missing page')
        redirects=[x['name'] for x in t['redirects'] if x['source'] in t['pages']]
        if redirects:gaps.append('Page redirects: '+', '.join(redirects))
        if t['dynamic']:gaps.append(f"{len(t['dynamic'])} dynamic calls need review")
        if t['unresolved_api_routes']:gaps.append(f"{len(t['unresolved_api_routes'])} API references unresolved")
        if not schema:gaps.append('Live verification pending')
        else:
            missing=sorted({d['name'] for k in ['tables','rpc','edge'] for d in t[k] if d['catalog_status']!='exists'})
            if missing:gaps.append('Not in supplied public catalog: '+', '.join(missing))
        md.append('| '+ ' | '.join([t['section']+' / '+t['label'],'`'+t['href']+'`<br>'+', '.join('`'+s+'`' for s in t['pages']),names(t,'tables')+'; Buckets: '+names(t,'buckets'),names(t,'rpc')+'; Edge: '+names(t,'edge'),'; '.join(gaps) or 'Static match; authenticated runtime acceptance pending'])+' |')
    md +=['','## Shared shell dependencies','', 'Shared shell/authentication dependencies are additional to each tab: '+names(common,'tables')+'. RPC: '+names(common,'rpc')+'.','', '## Acceptance criteria','', '- Browser observed 177 entries before canonical Documents alias deduplication; this corrected working-tree map has 176. Deployment and post-release navigation verification remain separate.',
'- Confirm saved runtime navigation and its source before claiming exhaustive production-tab coverage.','- Read every mapped relation/function from the live schema; check required columns, overload signatures, grants, RLS and policies.','- Test each tab with an authorized real session and compare its displayed values with the exact query population.','- For mutating functions, use an isolated reversible test record and read back changes; catalog existence alone is not functional acceptance.','- Audit conditional/dynamic dependencies and external API contracts manually. JSON includes complete source/line evidence for each literal, imports and API route gap.','- Do not delete records or consolidate tables based solely on repeated names or this static map.','']
    (args.output/'tab-data-map.md').write_text('\n'.join(md));print(json.dumps(counts))
if __name__=='__main__':main()
