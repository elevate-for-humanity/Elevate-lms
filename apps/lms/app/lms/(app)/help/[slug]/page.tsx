import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getHelpArticle, HELP_ARTICLES } from '@/lib/lms/help-articles';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const article = getHelpArticle((await params).slug);
  return { title: article ? `${article.title} | Help Center` : 'Help Center' };
}

export default async function HelpArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const article = getHelpArticle(slug);
  if (!article) notFound();
  const supabase = await createClient();
  const { user } = await getVerifiedUser(supabase);
  if (!user) redirect(`/login?redirect=/lms/help/${slug}`);

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <Link href="/lms/help" className="text-sm font-semibold text-brand-blue-700 underline">← Help Center</Link>
      <h1 className="mt-4 text-3xl font-bold text-slate-900">{article.title}</h1>
      <p className="mt-3 text-lg text-slate-700">{article.summary}</p>
      <ol className="mt-6 list-decimal space-y-3 pl-6 text-slate-800">
        {article.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <div className="mt-8 flex flex-wrap gap-3">
        {article.related.map((link) => (
          <Link key={link.href} href={link.href} className="rounded-lg bg-brand-blue-600 px-4 py-2 font-semibold text-white hover:bg-brand-blue-700">
            {link.label}
          </Link>
        ))}
        <Link href="/lms/support" className="rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-800 hover:bg-slate-50">
          Still need help? Contact Support
        </Link>
      </div>
      <nav aria-label="More help topics" className="mt-10 border-t border-slate-200 pt-6">
        <h2 className="font-semibold text-slate-900">More help topics</h2>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {HELP_ARTICLES.filter((a) => a.slug !== slug).map((a) => (
            <li key={a.slug}>
              <Link href={`/lms/help/${a.slug}`} className="text-brand-blue-700 underline">{a.title}</Link>
            </li>
          ))}
        </ul>
      </nav>
    </main>
  );
}
