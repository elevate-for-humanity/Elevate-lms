import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { withAuth } from '@/lib/with-auth';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { generateBlogSocialPackage } from '@/lib/social/blog-social-pipeline';
import { aiChat } from '@/lib/ai/ai-service';
import { longJobDeadlineSignal } from '@/lib/ai/deadline-chain';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type GenerateBody = {
  contentSource?: 'blog' | 'ai' | 'manual';
  count?: number;
  program?: string;
};

const _POST = withAuth(
  async (req: NextRequest, _context, user) => {
    const body = (await req.json().catch(() => ({}))) as GenerateBody;
    const contentSource = body.contentSource ?? 'blog';
    const count = Math.max(1, Math.min(Number(body.count) || 12, 90));

    if (contentSource === 'manual') {
      return NextResponse.json({
        success: true,
        posts: [],
        source: 'manual',
        message: 'Manual campaigns are authored in the campaign editor and are not auto-generated.',
      });
    }

    if (contentSource === 'ai') {
      try {
        const result = await aiChat({
          actorId: user.id,
          signal: longJobDeadlineSignal(),
          messages: [
            { role: 'system', content: 'You write short, professional social media posts for a workforce training institute. Return one post per line, no numbering, no markdown.' },
            { role: 'user', content: `Write ${Math.min(count, 30)} distinct social media posts${body.program && body.program !== 'all' ? ` about the ${body.program} program` : ' about career training and apprenticeship programs'} at Elevate for Humanity in Indianapolis. Each post under 280 characters, include a call to action, no invented statistics or dates.` },
          ],
          temperature: 0.7,
          maxTokens: 2000,
        });
        const posts = result.content.split('\n').map((line) => line.trim()).filter(Boolean)
          .slice(0, count).map((caption) => ({ caption }));
        if (!posts.length) throw new Error('AI provider returned no posts');
        return NextResponse.json({ success: true, posts, source: 'ai', count: posts.length, program: body.program ?? 'all' });
      } catch {
        return NextResponse.json(
          { success: false, error: 'AI social generation is unavailable right now. Use Blog Posts or Manual, or retry shortly.' },
          { status: 502 },
        );
      }
    }

    const db = await requireAdminClient();
    if (!db) return NextResponse.json({ error: 'Service unavailable' }, { status: 503 });

    const { data: posts, error } = await db
      .from('blog_posts')
      .select('id,title,slug,excerpt,social_post_caption,published_at')
      .eq('published', true)
      .eq('share_to_social', true)
      .order('published_at', { ascending: false })
      .limit(count);

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    const generated = await Promise.all((posts ?? []).map(async (post) => {
      const result = await generateBlogSocialPackage(post);
      return {
        blogId: post.id,
        caption: `${result.package.caption}\n\n${result.package.hashtags.join(' ')}`,
        reel: result.package,
        provider: result.provider,
        model: result.model,
      };
    }));

    return NextResponse.json({
      success: true,
      posts: generated,
      source: 'blog_posts',
      count: generated.length,
      program: body.program ?? 'all',
    });
  },
  { roles: ['admin'] },
);

export const POST = withApiAudit('/api/social-media/generate', _POST);
