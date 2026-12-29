import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ScrollNarrator } from '@/components/home/ScrollNarrator';
import { tenantSectionNarration } from '@/components/tenant/tenant-scroll-narration';

const voice = vi.hoisted(() => ({ play: vi.fn(), prepare: vi.fn(), stop: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: () => '/sites/paul' }));
vi.mock('@/hooks/useHvacVideoDock', () => ({ useHvacVideoDock: () => ({ dock: null, pending: false }) }));
vi.mock('@/components/voice/useNaturalVoice', () => ({
  useNaturalVoice: () => ({ ...voice, isLoading: false, isPlaying: false }),
  stopAllNaturalVoicePlayback: vi.fn(),
  NATURAL_VOICE_STOP_EVENT: 'elevate:natural-voice-stop',
}));
beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); localStorage.clear(); voice.play.mockResolvedValue(true); voice.prepare.mockResolvedValue(true); });
afterEach(() => { cleanup(); Reflect.deleteProperty(navigator,'userActivation'); vi.restoreAllMocks(); vi.useRealTimers(); });
const hero = { id:'hero', type:'hero' as const, content:{title:'Paul',narration:'Paul approved spoken introduction.',audioUrl:''} };
const detail = { id:'detail',type:'services' as const,content:{title:'Training pathways',text:'Choose your opportunity.',items:[{title:'CDL training',description:"Commercial driver's license training."}]} };
async function advance(ms: number) { await act(async () => { vi.advanceTimersByTime(ms); }); }

it('hands actual tenant narration markers to the existing scroll engine, with no play button required', async () => {
  let active=false;
  Object.defineProperty(navigator,'userActivation',{configurable:true,get:()=>({hasBeenActive:active,isActive:active})});
  let current=0;
  const {container}=render(<><main><section {...tenantSectionNarration(hero,true)}/><section {...tenantSectionNarration(detail,true)}/></main><ScrollNarrator /></>);
  [...container.querySelectorAll('main > section')].forEach((node,index) => {
    node.getBoundingClientRect = () => ({top: current===index?0:2000,bottom: current===index?400:2400,height:400} as DOMRect);
  });
  await advance(1400);
  expect(voice.play).not.toHaveBeenCalled();
  active=true; fireEvent.pointerDown(document.body);
  await advance(500);
  expect(voice.play).toHaveBeenCalledWith('Paul approved spoken introduction.',expect.objectContaining({voice:'warm'}));
  current=1; fireEvent.scroll(window); await advance(2500);
  expect(voice.play).toHaveBeenCalledWith(expect.stringContaining('Training pathways. Choose your opportunity. CDL training.'),expect.objectContaining({voice:'warm'}));
  expect(screen.getByRole('button',{name:'Stop page narration'})).toBeTruthy();
});

it('excludes private/hidden and unapproved sections and never speaks form field values', () => {
  expect(tenantSectionNarration(hero,false)).toEqual({});
  expect(tenantSectionNarration({...hero,visible:false},true)).toEqual({});
  const form=tenantSectionNarration({id:'form',type:'contact_form',content:{title:'Contact us',fields:[{value:'private input'}]}},true);
  expect(form['data-narration']).toBe('Contact us.');
  expect(form['data-narration']).not.toContain('private input');
  expect(tenantSectionNarration({id:'video',type:'video',content:{title:'Recorded production'}},true)).toEqual({});
  const choice=tenantSectionNarration({id:'cta',type:'cta',settings:{layout:'choices'},content:{title:'Choose',items:[{label:'Students',description:'Hidden until selected'}]}},true);
  expect(choice['data-narration']).toBe('Choose. Students.');
});
