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

it('lets operators inspect retired task history and switch back to current tasks', async () => {
  const fetcher = vi.fn(async (url: string) => {
    const view = new URL(url, 'https://studio.invalid').searchParams.get('view');
    const task = view === 'openhands-history'
      ? {id: 'legacy', title: 'Stored approval', status: 'awaiting_approval', tool_name: 'openhands.execute'}
      : {id: 'current', title: 'Pending review', status: 'awaiting_approval', tool_name: null};
    return Response.json({tasks: [{...task, created_at: '2026-11-25T12:00:00Z'}]});
  });
  vi.stubGlobal('fetch', fetcher);
  render(<TasksClient embedded conversationId="test-conversation" />);
  expect(await screen.findByText('Pending review')).toBeVisible();
  const history = screen.getByRole('button', {name: 'OpenHands history'});
  fireEvent.click(history);
  expect(await screen.findByText('Stored approval')).toBeVisible();
  expect(screen.queryByRole('button', {name:'Approve'})).toBeNull();
  expect(history).toHaveAttribute('aria-pressed','true');
  fireEvent.click(history);
  expect(await screen.findByText('Pending review')).toBeVisible();
  expect(screen.getByRole('button',{name:'Approve'})).toBeVisible();
  for (const [url] of fetcher.mock.calls) {
    expect(new URL(url,'https://studio.invalid').searchParams.get('conversationId')).toBe('test-conversation');
  }
});
