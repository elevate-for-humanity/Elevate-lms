import { NextResponse } from 'next/server';

export function GET() {
 return NextResponse.json({
  id:'/pwa/invicta',name:'Invicta — Autonomous Coding Studio',short_name:'Invicta',
  description:'Invicta is Elevate for Humanity\'s autonomous coding studio: describe what you need built and the AI agent team plans, builds, verifies, and ships it.',
  start_url:'/apps/invicta/studio',scope:'/',display:'standalone',
  background_color:'#000000',theme_color:'#000000',
  icons:[{src:'/icons/invicta/icon-192.png',sizes:'192x192',type:'image/png',purpose:'any'},
    {src:'/icons/invicta/icon-512.png',sizes:'512x512',type:'image/png',purpose:'any'},
    {src:'/icons/invicta/icon-192-maskable.png',sizes:'192x192',type:'image/png',purpose:'maskable'},
    {src:'/icons/invicta/icon-512-maskable.png',sizes:'512x512',type:'image/png',purpose:'maskable'}]
  ,shortcuts:[{name:'Invicta Studio',short_name:'Studio',url:'/apps/invicta/studio'},{name:'Invicta home',short_name:'Home',url:'/apps/invicta'},{name:'Plans and free trial',short_name:'Plans',url:'/apps/invicta/start-trial'}]
 },{headers:{'Cache-Control':'public, max-age=300'}});
}

