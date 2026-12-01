import {
  AlertTriangle,
  BarChart3,
  Building2,
  CheckSquare,
  FileStack,
  LayoutDashboard,
  LogOut,
  Menu,
  ReceiptText,
  Search,
  Settings,
  Upload,
  X,
} from 'lucide-react';
import React, { useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import type { AppPage } from '../types/billwise';

interface AppShellProps {
  activePage: AppPage;
  onNavigate: (page: AppPage) => void;
  breadcrumbTitle: string;
  children: React.ReactNode;
}

const NAV_GROUPS: Array<{
  label: string;
  items: Array<{ id: AppPage; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    label: 'Workspace',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'upload', label: 'Upload Centre', icon: Upload },
      { id: 'documents', label: 'Document Library', icon: FileStack },
      { id: 'transactions', label: 'Transactions', icon: ReceiptText },
    ],
  },
  {
    label: 'Verification',
    items: [
      { id: 'reviews', label: 'Review Centre', icon: CheckSquare },
      { id: 'discrepancies', label: 'Discrepancies', icon: AlertTriangle },
      { id: 'suppliers', label: 'Suppliers', icon: Building2 },
    ],
  },
  {
    label: 'Intelligence',
    items: [
      { id: 'analytics', label: 'Analytics', icon: BarChart3 },
      { id: 'search', label: 'Search & Query', icon: Search },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

export function AppShell({ activePage, onNavigate, breadcrumbTitle, children }: AppShellProps) {
  const { business, firebaseUser, documents, discrepancies, businessEvents, logout, dataError } =
    useWorkspace();
  const [mobileOpen, setMobileOpen] = useState(false);

  const pendingReviewsCount =
    documents.filter((d) => d.status === 'review_required').length +
    businessEvents.filter((e) => !e.confirmed).length;
  const openDiscrepanciesCount = discrepancies.filter((d) => d.status === 'open').length;

  const isNavItemActive = (id: AppPage) => {
    if (id === 'documents' && activePage === 'document-review') return true;
    if (id === 'transactions' && activePage === 'transaction-details') return true;
    return activePage === id;
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-white border-r border-slate-200">
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 shrink-0">
        <button
          type="button"
          onClick={() => {
            onNavigate('dashboard');
            setMobileOpen(false);
          }}
          className="text-left focus-visible:outline-none"
        >
          <span className="font-display text-lg font-bold tracking-tight text-slate-900">
            BillWise
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900"
          aria-label="Close menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="px-5 py-3.5 border-b border-slate-100">
        <p className="text-xs font-medium text-slate-500 truncate">Active Workspace</p>
        <p className="text-sm font-semibold text-slate-900 truncate mt-0.5">
          {business?.name || 'Business Workspace'}
        </p>
        <p className="text-xs text-slate-500 mt-0.5 truncate">
          {business?.currency || 'INR'}
          {business?.gstin ? ` · ${business.gstin}` : ''}
        </p>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <p className="px-3 mb-2 text-xs font-medium text-slate-400">{group.label}</p>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = isNavItemActive(item.id);
                const count =
                  item.id === 'reviews'
                    ? pendingReviewsCount
                    : item.id === 'discrepancies'
                      ? openDiscrepanciesCount
                      : 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onNavigate(item.id);
                      setMobileOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-teal-400' : 'text-slate-400'}`} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {count > 0 && (
                      <span
                        className={`font-mono-num text-xs shrink-0 ${
                          active ? 'text-teal-300' : item.id === 'discrepancies' ? 'text-rose-600' : 'text-amber-600'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="p-4 border-t border-slate-200 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-900 truncate">
              {firebaseUser?.displayName || 'Account'}
            </p>
            <p className="text-xs text-slate-500 truncate">{firebaseUser?.email}</p>
          </div>
          <button
            type="button"
            onClick={logout}
            title="Sign out"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[82vw] h-full z-10">{renderSidebarContent()}</aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">
                {business?.name || 'BillWise'}
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-display font-semibold text-slate-900 truncate">
                {breadcrumbTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('upload')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4" />
              <span>Upload Documents</span>
            </button>
          </div>
        </header>

        {dataError && (
          <div className="mx-4 sm:mx-8 mt-4 px-4 py-3 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-800">
            {dataError}
          </div>
        )}

        <main className="flex-1 px-4 sm:px-8 py-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
