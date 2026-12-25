import type {Metadata} from 'next';
import {INVICTA_PLAY_MANIFEST} from '@/lib/invicta/play-distribution';
export const metadata:Metadata={manifest:INVICTA_PLAY_MANIFEST};
export default function PlayLayout({children}:{children:React.ReactNode}){return children}
