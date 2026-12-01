import { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Sponsor Licensing',
  keywords: ["tuition", "pricing", "WIOA funding", "financial aid", "Indiana"], description: 'Sponsor Licensing page content.',
};

const SPONSOR_LICENSE_TIERS = [
  {
    name: 'Starter',
    price: 500,
    period: 'month',
    description: 'Perfect for small training organizations',
    features: ['Up to 50 students', 'Core LMS features', 'Email support', 'Basic reporting'],
  },
  {
    name: 'Professional',
    price: 1500,
    period: 'month',
    description: 'For growing training providers',
    features: ['Up to 250 students', 'Advanced LMS features', 'Priority support', 'Custom branding', 'API access'],
    popular: true,
  },
  {
    name: 'Enterprise',
    price: 5000,
    period: 'month',
    description: 'For large organizations',
    features: ['Unlimited students', 'Full platform access', 'Dedicated support', 'White-label options', 'Custom integrations', 'On-site training'],
  },
];

export default function Page() {
  return (
    <div className="min-h-screen bg-slate-50">
      <section className="bg-gradient-to-br from-brand-blue-700 to-brand-blue-900 text-white py-16">
        <div className="max-w-7xl mx-auto px-4">
          <h1 className="text-3xl font-bold">Sponsor Licensing</h1>
          <p className="text-blue-200">Resources to support your success.</p>
        </div>
      </section>
      <section className="py-12">
        <div className="max-w-7xl mx-auto px-4">
          <p className="text-center text-slate-700 max-w-2xl mx-auto">
            Sponsor licensing — monthly platform licensing for training organizations, priced by students.
          </p>
          <div className="grid md:grid-cols-3 gap-8 mt-10 mb-12">
            {SPONSOR_LICENSE_TIERS.map((tier) => (
              <div key={tier.name} className={`bg-white rounded-2xl p-8 shadow-sm ${tier.popular ? 'ring-2 ring-brand-blue-600' : ''}`}>
                {tier.popular && <span className="bg-brand-blue-600 text-white text-xs font-bold px-3 py-1 rounded-full">Most Popular</span>}
                <h3 className="text-xl font-bold text-slate-900 mt-4 mb-2">{tier.name}</h3>
                <p className="text-slate-600 text-sm mb-4">{tier.description}</p>
                <div className="mb-6">
                  <span className="text-4xl font-bold text-slate-900">${tier.price.toLocaleString()}</span>
                  <span className="text-slate-500">/{tier.period}</span>
                </div>
                <ul className="space-y-3 mb-8">
                  {tier.features.map((feature) => (
                    <li key={feature} className="text-sm text-slate-600">{feature}</li>
                  ))}
                </ul>
                <Link href="/contact" className="block w-full text-center bg-brand-blue-600 text-white font-bold py-3 px-6 rounded-lg hover:bg-brand-blue-700 transition-colors">
                  Get Started
                </Link>
              </div>
            ))}
          </div>
          <div className="text-center">
            <p className="text-slate-700 mb-6">
              <Link href="/license/pricing" className="font-bold text-brand-blue-700 underline hover:text-brand-blue-900">
                See License Pricing for full details
              </Link>
            </p>
            <Link href="/" className="bg-brand-blue-600 text-white font-bold py-3 px-8 rounded-lg hover:bg-brand-blue-700">Back to Home</Link>
          </div>
        </div>
      </section>
    </div>
  );
}
