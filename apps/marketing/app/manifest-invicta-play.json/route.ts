import { NextResponse } from 'next/server';
import { INVICTA_PLAY_PATH } from '@/lib/invicta/play-distribution';
export function GET(){
  return NextResponse.json({
    id:'/pwa/invicta-play',name:'Invicta — Autonomous Coding Studio',short_name:'Invicta',
    description:'Access your existing Invicta account, workspace verification, activity and support.',
    start_url:INVICTA_PLAY_PATH,scope:INVICTA_PLAY_PATH,display:'standalone',
    background_color:'#000000',theme_color:'#000000',
    icons:[{src:'/icons/invicta/icon-192.png',sizes:'192x192',type:'image/png',purpose:'any'},
      {src:'/icons/invicta/icon-512.png',sizes:'512x512',type:'image/png',purpose:'any'},
      {src:'/icons/invicta/icon-192-maskable.png',sizes:'192x192',type:'image/png',purpose:'maskable'},
      {src:'/icons/invicta/icon-512-maskable.png',sizes:'512x512',type:'image/png',purpose:'maskable'}],
  },{headers:{'Cache-Control':'public, max-age=300'}});
}
