import { ArrowRight, Building2, FileSpreadsheet, FileText, Mic, ScanLine } from 'lucide-react';
import React, { useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';

export function SignInView() {
  const { signInWithGoogle } = useWorkspace();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogin = async () => {
    setError(null);
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in was cancelled or failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      <header className="h-16 px-6 sm:px-10 bg-white border-b border-slate-200 flex items-center justify-between">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900">
          BillWise
        </span>
        <button
          type="button"
          onClick={handleLogin}
          disabled={loading}
          className="px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
        >
          {loading ? 'Signing in...' : 'Sign in with Google'}
        </button>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 sm:px-10 py-14 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
        <div className="lg:col-span-7 space-y-6">
          <p className="text-sm font-medium text-teal-700">
            Multimodal Business Document Intelligence
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-tight [text-wrap:balance]">
            Unify invoices, PDFs, supplier voice notes, and spreadsheets into one audited ledger.
          </h1>
          <p className="text-base text-slate-600 leading-relaxed max-w-2xl">
            Built for small retailers, wholesalers, distributors, and MSMEs. BillWise routes each
            incoming file to its dedicated extraction pipeline, resolves supplier identities, links
            related records across modalities, and surfaces mathematical or cross-document
            discrepancies for review.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <ScanLine className="w-4 h-4 text-teal-700" />
                <span>Invoice & Receipt Images</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Layout-aware field extraction with region provenance and arithmetic validation.
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <FileText className="w-4 h-4 text-teal-700" />
                <span>Digital & Scanned PDFs / DOCX</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Automatic digital vs. scanned PDF routing with page-level source traceability.
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Mic className="w-4 h-4 text-teal-700" />
                <span>Supplier Audio Voice Notes</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Speech-to-text transcription and delivery/damage event extraction with user review.
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <FileSpreadsheet className="w-4 h-4 text-teal-700" />
                <span>CSV & Excel Registers</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Interactive column mapping, schema normalisation, and three-tier duplicate checks.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-6">
            <div className="space-y-1.5">
              <h2 className="font-display text-xl font-semibold text-slate-900">
                Access your workspace
              </h2>
              <p className="text-sm text-slate-600">
                Sign in with your Google account to create or open your isolated business ledger.
              </p>
            </div>

            {error && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={handleLogin}
              disabled={loading}
              className="w-full flex items-center justify-center gap-2.5 px-4 py-3 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors disabled:opacity-60"
            >
              <span>{loading ? 'Connecting...' : 'Continue with Google'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="pt-4 border-t border-slate-100 text-xs text-slate-500 space-y-1.5">
              <p>Business-level data isolation enforced per authenticated account.</p>
              <p>Uncertain financial extractions always require explicit human approval.</p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

export function BusinessSetupView() {
  const { setupBusiness, firebaseUser, logout } = useWorkspace();
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('Wholesale & Retail Distribution');
  const [gstin, setGstin] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [address, setAddress] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please enter your business name.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await setupBusiness({ name, industry, gstin, currency, address });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create business workspace.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      <header className="h-16 px-6 sm:px-10 bg-white border-b border-slate-200 flex items-center justify-between">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900">
          BillWise
        </span>
        <div className="flex items-center gap-4 text-sm text-slate-600">
          <span className="hidden sm:inline">{firebaseUser?.email}</span>
          <button
            type="button"
            onClick={logout}
            className="text-slate-600 hover:text-slate-900 font-medium"
          >
            Sign out
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="max-w-xl w-full bg-white border border-slate-200 rounded-xl p-8 space-y-6">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-teal-700 text-sm font-medium">
              <Building2 className="w-4 h-4" />
              <span>Workspace Onboarding</span>
            </div>
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Set up your business profile
            </h1>
            <p className="text-sm text-slate-600">
              All uploaded documents, suppliers, canonical transactions, and discrepancy reports
              will be isolated to this workspace.
            </p>
          </div>

          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-700">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Business Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Narmada Wholesale Provisions"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Business Type
                </label>
                <select
                  value={industry}
                  onChange={(e) => setIndustry(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                >
                  <option>Wholesale & Retail Distribution</option>
                  <option>Small Retailer / General Store</option>
                  <option>MSME Manufacturing</option>
                  <option>FMCG & Agro Distributor</option>
                  <option>Accounting & Bookkeeping Firm</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Default Currency
                </label>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                >
                  <option value="INR">INR — Indian Rupee</option>
                  <option value="USD">USD — US Dollar</option>
                  <option value="EUR">EUR — Euro</option>
                  <option value="GBP">GBP — British Pound</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                GSTIN / Tax Registration ID (Optional)
              </label>
              <input
                type="text"
                value={gstin}
                onChange={(e) => setGstin(e.target.value)}
                placeholder="e.g., 29ABCDE1234F1Z5"
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Business Address (Optional)
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="City, State"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
              />
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors disabled:opacity-60"
              >
                {submitting ? 'Creating Workspace...' : 'Create Business Workspace'}
              </button>
            </div>
          </form>
        </div>
      </main>
    </div>
  );
}
