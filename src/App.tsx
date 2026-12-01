import React, { useState } from 'react';
import { AppShell } from './components/AppShell';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useWorkspace, WorkspaceProvider } from './context/WorkspaceContext';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { BusinessSetupView, SignInView } from './pages/AuthAndSetup';
import { DashboardPage } from './pages/DashboardPage';
import { DiscrepancyCentrePage } from './pages/DiscrepancyCentrePage';
import { DocumentLibraryPage } from './pages/DocumentLibraryPage';
import { DocumentReviewPage } from './pages/DocumentReviewPage';
import { SearchPage, SettingsPage } from './pages/SearchAndSettingsPages';
import { ReviewCentrePage, SupplierDirectoryPage } from './pages/SuppliersAndReviewsPages';
import { TransactionDetailsPage, TransactionExplorerPage } from './pages/TransactionPages';
import { UploadCentrePage } from './pages/UploadCentrePage';
import type { AppPage } from './types/billwise';

const PAGE_TITLES: Record<AppPage, string> = {
  dashboard: 'Dashboard',
  upload: 'Upload Centre',
  documents: 'Document Library',
  'document-review': 'Document Review',
  transactions: 'Transaction Explorer',
  'transaction-details': 'Transaction Details',
  suppliers: 'Supplier Directory',
  reviews: 'Review Centre',
  discrepancies: 'Discrepancy Centre',
  analytics: 'Business Analytics',
  search: 'Intelligent Search',
  settings: 'Settings',
};

function BillWiseWorkspace() {
  const { firebaseUser, authLoading, business, businessLoading } = useWorkspace();
  const [activePage, setActivePage] = useState<AppPage>('dashboard');
  const [selectedDocId, setSelectedDocId] = useState<string>('');
  const [selectedTxId, setSelectedTxId] = useState<string>('');

  if (authLoading || businessLoading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center">
        <div className="text-center space-y-2">
          <p className="font-display text-lg font-bold text-slate-900">BillWise</p>
          <p className="text-xs text-slate-500">Loading workspace...</p>
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return <SignInView />;
  }

  if (!business) {
    return <BusinessSetupView />;
  }

  const openDocument = (docId: string) => {
    setSelectedDocId(docId);
    setActivePage('document-review');
  };

  const openTransaction = (txId: string) => {
    setSelectedTxId(txId);
    setActivePage('transaction-details');
  };

  return (
    <AppShell
      activePage={activePage}
      onNavigate={setActivePage}
      breadcrumbTitle={PAGE_TITLES[activePage]}
    >
      {activePage === 'dashboard' && (
        <DashboardPage
          onNavigate={setActivePage}
          onSelectTransaction={openTransaction}
          onSelectDocument={openDocument}
        />
      )}
      {activePage === 'upload' && (
        <UploadCentrePage
          onSelectDocument={openDocument}
          onSelectTransaction={openTransaction}
        />
      )}
      {activePage === 'documents' && (
        <DocumentLibraryPage
          onSelectDocument={openDocument}
          onSelectTransaction={openTransaction}
          onGoUpload={() => setActivePage('upload')}
        />
      )}
      {activePage === 'document-review' && (
        <DocumentReviewPage
          key={selectedDocId}
          documentId={selectedDocId}
          onBack={() => setActivePage('documents')}
          onSelectTransaction={openTransaction}
        />
      )}
      {activePage === 'transactions' && (
        <TransactionExplorerPage
          onSelectTransaction={openTransaction}
          onGoUpload={() => setActivePage('upload')}
        />
      )}
      {activePage === 'transaction-details' && (
        <TransactionDetailsPage
          key={selectedTxId}
          transactionId={selectedTxId}
          onBack={() => setActivePage('transactions')}
          onSelectDocument={openDocument}
          onGoDiscrepancies={() => setActivePage('discrepancies')}
        />
      )}
      {activePage === 'suppliers' && (
        <SupplierDirectoryPage onSelectTransaction={openTransaction} />
      )}
      {activePage === 'reviews' && (
        <ReviewCentrePage
          onSelectDocument={openDocument}
          onSelectTransaction={openTransaction}
          onGoSuppliers={() => setActivePage('suppliers')}
        />
      )}
      {activePage === 'discrepancies' && (
        <DiscrepancyCentrePage
          onSelectTransaction={openTransaction}
          onSelectDocument={openDocument}
        />
      )}
      {activePage === 'analytics' && <AnalyticsPage />}
      {activePage === 'search' && <SearchPage onSelectTransaction={openTransaction} />}
      {activePage === 'settings' && <SettingsPage />}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WorkspaceProvider>
        <BillWiseWorkspace />
      </WorkspaceProvider>
    </ErrorBoundary>
  );
}
