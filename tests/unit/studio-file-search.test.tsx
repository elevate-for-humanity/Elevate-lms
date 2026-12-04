import {expect,it,vi,afterEach} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
vi.mock('next/dynamic',()=>({default:()=>()=>null}));
import Workspace from '@/components/studio/DevStudioEditorWorkspace';
const checkout = { branch: 'main', commitSha: 'a'.repeat(40), remoteCommitSha: null };
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('limits the initial file list but lets search find a file beyond that limit',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({...checkout,tree:Array.from({length:300},(_,i)=>({name:`file-${i}.html`,path:`file-${i}.html`,type:'file'}))}))));
 render(<Workspace/>);await screen.findByRole('button',{name:'file-0.html',exact:true});
 expect(screen.queryByRole('button',{name:'file-299.html',exact:true})).toBeNull();
 fireEvent.change(screen.getByLabelText('Search repository files'),{target:{value:'file-299'}});
 expect(screen.getByRole('button',{name:'file-299.html',exact:true})).toBeTruthy();expect(screen.queryByRole('button',{name:'file-0.html',exact:true})).toBeNull();
});

it('shows a verified empty checkout without treating an unverified result as empty', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ...checkout, tree: [] })));
  render(<Workspace />);
  expect(await screen.findByText('This verified checkout has no visible files.')).toBeTruthy();
});

it('shows an unavailable file tree for a response without the checkout identity', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ branch: 'main', tree: [] })));
  render(<Workspace />);
  expect(
    await screen.findByText('File tree unavailable. Refresh repository status or sync the container.'),
  ).toBeTruthy();
  expect(screen.queryByText('This verified checkout has no visible files.')).toBeNull();
});
