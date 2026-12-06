import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import TasksClient from '@/apps/admin/app/studio/tasks/TasksClient';

afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('retains an owned task approval error after refresh without replaying approval',async()=>{
 const message='A reviewer must confirm the proposed change.';
 const fetcher=vi.fn(async(_url:string,init?:RequestInit)=>init?.method==='POST'
  ? Response.json({error:message,code:'REVIEW_REQUIRED'},{status:409})
  : Response.json({tasks:[{id:'original',title:'Original repair',status:'awaiting_approval',priority:'normal',
    requires_approval:true,created_at:'2026-11-22T10:00:00Z',ai_agents:null}]}));
 vi.stubGlobal('fetch',fetcher);
 render(<TasksClient embedded/>);
 fireEvent.click(await screen.findByRole('button',{name:/Approve/}));
 expect(await screen.findByRole('alert')).toHaveTextContent(message);
 fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
 await waitFor(()=>expect(fetcher.mock.calls.filter(([,init])=>!init?.method)).toHaveLength(2));
 expect(screen.getByRole('alert')).toHaveTextContent(message);
 expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1);
});
it('reports an unreadable failed approval without exposing response bodies',async()=>{
 vi.stubGlobal('fetch',vi.fn(async(_url:string,init?:RequestInit)=>init?.method==='POST'
  ? new Response('private gateway details',{status:502})
  : Response.json({tasks:[{id:'original',title:'Original repair',status:'awaiting_approval',priority:'normal',
    requires_approval:true,created_at:'2026-11-22T10:00:00Z',ai_agents:null}]})));
 render(<TasksClient embedded/>);
 fireEvent.click(await screen.findByRole('button',{name:/Approve/}));
 expect(await screen.findByRole('alert')).toHaveTextContent('Task approval could not be confirmed.');
 expect(screen.queryByText(/private gateway/)).toBeNull();
});

it('preserves stored OpenHands states as read-only history while owned approvals stay actionable', async () => {
  const tasks = [
    {id: 'retired-pending', title: 'Historical request', status: 'awaiting_approval', tool_name: 'openhands.execute'},
    {id: 'retired-running', title: 'Historical dispatch', status: 'running', tool_name: 'openhands.execute'},
    {id: 'owned', title: 'Owned request', status: 'awaiting_approval', tool_name: null},
  ].map(task => ({...task, created_at: '2026-11-25T12:00:00Z'}));
  const fetcher = vi.fn(async () => Response.json({tasks}));
  vi.stubGlobal('fetch', fetcher);
  render(<TasksClient embedded />);
  await screen.findByText('Historical dispatch');
  expect(screen.getAllByRole('button', {name: 'Approve'})).toHaveLength(1);
  expect(screen.getAllByRole('button', {name: 'Reject and cancel'})).toHaveLength(1);
  expect(screen.queryByRole('button', {name: 'Cancel'})).toBeNull();
  expect(screen.getByText('Retired OpenHands · recorded as running')).toBeVisible();
  expect(screen.getByText('Retired OpenHands · recorded as awaiting approval')).toBeVisible();
});

it('includes standalone historical repairs after a chat restores and can narrow history to that chat', async () => {
  const current = {id:'current', title:'Pending review', status:'awaiting_approval', tool_name:null};
  const legacy = {id:'legacy', title:'Standalone repair', status:'awaiting_approval', tool_name:'openhands.execute'};
  const chatReceipt = {...legacy, id:'linked', title:'Chat receipt'};
  const fetcher = vi.fn(async (url: string) => {
    const query = new URL(url, 'https://studio.invalid').searchParams;
    const tasks = query.get('view') === 'openhands-history'
      ? (query.has('conversationId') ? [chatReceipt] : [legacy,chatReceipt])
      : [current];
    return Response.json({tasks: tasks.map(task => ({...task, created_at:'2026-11-25T12:00:00Z'}))});
  });
  vi.stubGlobal('fetch', fetcher);
  render(<TasksClient embedded conversationId="test-conversation" />);
  await screen.findByText('Pending review');
  const history = screen.getByRole('button',{name:'OpenHands history'});
  fireEvent.click(history);
  expect(await screen.findByText('Standalone repair')).toBeVisible();
  expect(screen.queryByRole('button',{name:'Approve'})).toBeNull();
  const scope = screen.getByRole('combobox',{name:'History scope'});
  fireEvent.change(scope, {target:{value:'conversation'}});
  await waitFor(() => expect(screen.queryByText('Standalone repair')).toBeNull());
  expect(await screen.findByText('Chat receipt')).toBeVisible();
  fireEvent.click(history);
  expect(await screen.findByRole('button',{name:'Approve'})).toBeVisible();
  expect(fetcher.mock.calls.map(([url]) => {
    const q = new URL(url,'https://studio.invalid').searchParams;
    return [q.get('view'),q.get('conversationId')];
  })).toEqual([
    ['current','test-conversation'],['openhands-history',null],
    ['openhands-history','test-conversation'],['current','test-conversation'],
  ]);
});
