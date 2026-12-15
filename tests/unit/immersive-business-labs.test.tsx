import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BusinessRetailWorkbookLab from '@/components/lms/BusinessRetailWorkbookLab';
import ScenarioSimulator from '@/components/lms/ScenarioSimulator';
import type { LabStation } from '@/components/lms/ImmersiveLabScene';
import { BOOKKEEPING_MONTH_END_SIMULATION as config } from '@/lib/lms/simulations/bookkeeping-simulation';
import { scoreScenarioAttempt } from '@/lib/lms/scenario-simulation';

// Exercise the real workspace and form callbacks with an injected scene
// surface. These are UI/state tests, not WebGL rendering or live API tests.
const scene = vi.hoisted(()=>({unavailable:false}));
vi.mock('@/components/lms/ImmersiveLabScene', () => ({
  default: ({stations,active,onSelect,onAction}: {stations:LabStation[];active:string;onSelect:(id:string,evidenceId?:string)=>void;onAction:(id:string,actionId:string)=>void}) => {
    if(scene.unavailable) throw new Error('Synthetic renderer unavailable');
    return <div aria-label="Synthetic scene">
      {stations.map(station=><div key={station.id}>
        <button onClick={()=>onSelect(station.id)}>Scene: {station.title}</button>
        {station.id===active && station.actions?.map(action=><button key={action.id} onClick={()=>onAction(station.id,action.id)}>Scene choice: {station.id} {action.id}</button>)}
        {station.evidence?.map(item=><button key={item.id} onClick={()=>onSelect(station.id,item.id)}>Scene evidence: {item.title}</button>)}
      </div>)}
    </div>;
  },
}));
vi.mock('@/components/lms/WorkbookNarration',()=>({default:()=>null}));
afterEach(()=>{ cleanup(); scene.unavailable=false; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('immersive workspaces share original task state',()=>{
  it('keeps task navigation and the 2D fallback usable when the scene fails',async()=>{
    scene.unavailable=true;
    // React reports the intentionally thrown renderer error to the console.
    vi.spyOn(console,'error').mockImplementation(()=>{});
    render(<BusinessRetailWorkbookLab sectionNumber={13} readOnly onRecord={vi.fn()}/>);
    fireEvent.click(screen.getByRole('button',{name:'Explore in 3D'}));
    expect(await screen.findByText(/3D is unavailable on this device/)).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:/Work the calculations/}));
    const input=screen.getByLabelText('Regular gross margin (%)');
    expect(input).toBeVisible();
    fireEvent.change(input,{target:{value:'40'}});
    fireEvent.click(screen.getByRole('button',{name:'Close 3D workspace'}));
    expect(input).toHaveValue(40);
    expect(screen.getByLabelText('Practice case')).toBeVisible();
    expect(screen.getByRole('button',{name:'Add this attempt to Practice 3'})).toBeDisabled();
  });

  it('opens a real retail calculation from the scene, retains the case data, and saves only through Practice 3', async()=>{
    const record=vi.fn().mockResolvedValue(true);
    render(<BusinessRetailWorkbookLab sectionNumber={13} readOnly={false} onRecord={record}/>);
    expect(screen.getByRole('region',{name:'Retail store'})).toBeVisible();
    fireEvent.change(screen.getByLabelText('Practice case'),{target:{value:'1'}});
    fireEvent.click(screen.getByRole('button',{name:'Explore in 3D'}));
    fireEvent.click(await screen.findByRole('button',{name:'Scene: Make a decision'}));
    fireEvent.click(screen.getByRole('button',{name:'Scene choice: decision 0'}));
    fireEvent.click(screen.getByRole('button',{name:'Scene choice: decision 1'}));
    expect(screen.getByLabelText('Selling price, excluding tax')).toBeChecked();
    fireEvent.click(screen.getByRole('button',{name:'Scene evidence: Regular gross margin (%)'}));
    expect(screen.getAllByText(/^List price \$40, unit cost \$24/)[0]).toBeVisible();
    const margin=screen.getByLabelText('Regular gross margin (%)');
    await waitFor(()=>expect(margin).toHaveFocus());
    fireEvent.change(margin,{target:{value:'40'}});
    fireEvent.change(screen.getByLabelText('Discounted price before tax ($)'),{target:{value:'36'}});
    fireEvent.change(screen.getByLabelText('Receipt total including tax ($)'),{target:{value:'38.52'}});
    fireEvent.click(screen.getByRole('button',{name:'Scene: Record your reasoning'}));
    fireEvent.change(screen.getByLabelText('Explain your decision and show your working'),{target:{value:'Margin uses net selling price and tax follows the discount.'}});
    fireEvent.click(screen.getByRole('button',{name:'Close 3D workspace'}));
    expect(screen.getByLabelText('Practice case')).toHaveValue('1');
    expect(screen.getByLabelText('Regular gross margin (%)')).toHaveValue(40);
    expect(screen.getByLabelText('Selling price, excluding tax')).toBeChecked();
    expect(record).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Check this case'}));
    expect(screen.getByText('This case meets the self-check.')).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Add this attempt to Practice 3'}));
    await waitFor(()=>expect(record).toHaveBeenCalledTimes(1));
    expect(record).toHaveBeenCalledWith(expect.stringContaining('Case B'));
    expect(record).toHaveBeenCalledWith(expect.stringContaining('Receipt total including tax ($): 38.52'));
  });

  it('routes accounting evidence into the authored response and sends the original scoring payload',async()=>{
    const score=vi.fn().mockImplementation(async (_url:string,init:RequestInit)=>{
      const submission=JSON.parse(init.body as string);
      return Response.json({attempt:{...scoreScenarioAttempt(config,submission.responses,80),attempts:1}});
    });
    vi.stubGlobal('fetch',score);
    render(<ScenarioSimulator interaction={{id:'fake-month-end-simulation',type:'simulation',title:config.title,position:'end',completed:false,attempts:0,data:config}} courseId="synthetic-course" lessonId="synthetic-lesson"/>);
    fireEvent.click(screen.getByRole('button',{name:'Explore in 3D'}));
    fireEvent.click(await screen.findByRole('button',{name:'Scene choice: equipment-entry 1'}));
    expect(screen.getByRole('button',{name:'Debit Cash $1,200; Credit Equipment $1,200'})).toHaveAttribute('aria-pressed','true');
    fireEvent.click(screen.getByRole('button',{name:'Scene choice: equipment-entry 0'}));
    expect(screen.getByRole('button',{name:'Debit Equipment $1,200; Credit Cash $1,200'})).toHaveAttribute('aria-pressed','true');
    fireEvent.click(screen.getByRole('button',{name:'Scene evidence: Deposit in transit'}));
    const entry=screen.getByText(config.steps[5].kind==='inspect'?config.steps[5].items[1].observation:'invalid test fixture').parentElement!;
    await waitFor(()=>expect(entry).toHaveFocus());
    fireEvent.click(within(entry).getByRole('button',{name:'Defect — act on it'}));
    expect(score).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Close 3D workspace'}));
    const groups=screen.getAllByRole('group');
    expect(groups).toHaveLength(config.steps.length);
    const expected:number[]=[];
    config.steps.forEach((step,index)=>{
      const group=within(groups[index]);
      if(step.kind==='decide'){
        fireEvent.click(group.getByRole('button',{name:step.options[step.correct]}));
        expected.push(step.correct);
      } else if(step.kind==='calculate'){
        fireEvent.change(group.getByRole('spinbutton'),{target:{value:String(step.answer)}});
        expected.push(Math.round(step.answer*(step.responseScale??1)));
      } else {
        step.items.forEach(item=>{
          const container=group.getByText(item.observation).parentElement!;
          fireEvent.click(within(container).getByRole('button',{name:item.defect?'Defect — act on it':'Serviceable'}));
          expected.push(Number(item.defect));
        });
      }
    });
    fireEvent.click(screen.getByRole('button',{name:'Score my attempt'}));
    expect(await screen.findByText('Passed at 100%')).toBeVisible();
    expect(score).toHaveBeenCalledTimes(1);
    expect(score.mock.calls[0][0]).toBe('/api/learner/interactions');
    expect(JSON.parse(score.mock.calls[0][1].body as string)).toEqual({
      courseId:'synthetic-course',lessonId:'synthetic-lesson',interactionId:'fake-month-end-simulation',interactionType:'simulation',responses:expected,
    });
  });
});
