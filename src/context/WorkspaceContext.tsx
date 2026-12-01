import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { auth, db, googleAuthProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import { createBusinessWorkspace, ensureUserProfile } from '../lib/store';
import type {
  BillWiseDocument,
  Business,
  BusinessEvent,
  Discrepancy,
  ProcessingJob,
  Product,
  ReviewAction,
  Supplier,
  Transaction,
  UserProfile,
} from '../types/billwise';

interface WorkspaceContextValue {
  firebaseUser: User | null;
  authLoading: boolean;
  userProfile: UserProfile | null;
  business: Business | null;
  businessLoading: boolean;
  suppliers: Supplier[];
  products: Product[];
  documents: BillWiseDocument[];
  processingJobs: ProcessingJob[];
  transactions: Transaction[];
  businessEvents: BusinessEvent[];
  discrepancies: Discrepancy[];
  reviewActions: ReviewAction[];
  dataError: string | null;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  setupBusiness: (input: {
    name: string;
    industry: string;
    gstin: string;
    currency: string;
    address: string;
  }) => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function toMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  if (typeof ts === 'string') return Date.parse(ts) || 0;
  return 0;
}

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [business, setBusiness] = useState<Business | null>(null);
  const [businessLoading, setBusinessLoading] = useState(false);

  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [documents, setDocuments] = useState<BillWiseDocument[]>([]);
  const [processingJobs, setProcessingJobs] = useState<ProcessingJob[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [businessEvents, setBusinessEvents] = useState<BusinessEvent[]>([]);
  const [discrepancies, setDiscrepancies] = useState<Discrepancy[]>([]);
  const [reviewActions, setReviewActions] = useState<ReviewAction[]>([]);
  const [dataError, setDataError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setDataError(null);
      if (!user) {
        setUserProfile(null);
        setBusiness(null);
        setSuppliers([]);
        setProducts([]);
        setDocuments([]);
        setProcessingJobs([]);
        setTransactions([]);
        setBusinessEvents([]);
        setDiscrepancies([]);
        setReviewActions([]);
        setAuthLoading(false);
        return;
      }

      setBusinessLoading(true);
      try {
        const profile = await ensureUserProfile(
          user.uid,
          user.email || '',
          user.displayName || ''
        );
        setUserProfile(profile);

        if (profile.businessId) {
          const bizSnap = await getDoc(doc(db, 'businesses', profile.businessId));
          if (bizSnap.exists()) {
            setBusiness(bizSnap.data() as Business);
          } else {
            setBusiness(null);
          }
        } else {
          setBusiness(null);
        }
      } catch (err) {
        setDataError(err instanceof Error ? err.message : 'Failed to load workspace profile.');
      } finally {
        setBusinessLoading(false);
        setAuthLoading(false);
      }
    });

    return () => unsub();
  }, []);

  // Subscribe to business document & all business-scoped subcollections
  useEffect(() => {
    if (!firebaseUser || !business?.id) return;

    const uid = firebaseUser.uid;
    const bizId = business.id;
    const unsubs: Array<() => void> = [];

    // Live business document listener
    unsubs.push(
      onSnapshot(
        doc(db, 'businesses', bizId),
        (snap) => {
          if (snap.exists()) setBusiness(snap.data() as Business);
        },
        (err) => handleFirestoreError(err, OperationType.GET, `businesses/${bizId}`)
      )
    );

    const watchSubcollection = <T extends { createdAt?: unknown }>(
      subName: string,
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      sortFn?: (a: T, b: T) => number
    ) => {
      const path = `businesses/${bizId}/${subName}`;
      const q = query(
        collection(db, 'businesses', bizId, subName),
        where('ownerUid', '==', uid),
        where('businessId', '==', bizId)
      );
      unsubs.push(
        onSnapshot(
          q,
          (snap) => {
            const list = snap.docs.map((d) => d.data() as T);
            list.sort(sortFn || ((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)));
            setter(list);
          },
          (err) => {
            setDataError(`Permission or network issue reading ${subName}.`);
            handleFirestoreError(err, OperationType.LIST, path);
          }
        )
      );
    };

    watchSubcollection<Supplier>('suppliers', setSuppliers, (a, b) =>
      a.canonicalName.localeCompare(b.canonicalName)
    );
    watchSubcollection<Product>('products', setProducts, (a, b) =>
      a.canonicalName.localeCompare(b.canonicalName)
    );
    watchSubcollection<BillWiseDocument>('documents', setDocuments);
    watchSubcollection<ProcessingJob>('processingJobs', setProcessingJobs);
    watchSubcollection<Transaction>('transactions', setTransactions, (a, b) =>
      (b.transactionDate || '').localeCompare(a.transactionDate || '')
    );
    watchSubcollection<BusinessEvent>('businessEvents', setBusinessEvents);
    watchSubcollection<Discrepancy>('discrepancies', setDiscrepancies);
    watchSubcollection<ReviewAction>('reviewActions', setReviewActions);

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [firebaseUser, business?.id]);

  const signInWithGoogle = async () => {
    await signInWithPopup(auth, googleAuthProvider);
  };

  const logout = async () => {
    await signOut(auth);
  };

  const setupBusiness = async (input: {
    name: string;
    industry: string;
    gstin: string;
    currency: string;
    address: string;
  }) => {
    if (!firebaseUser) throw new Error('Not authenticated.');
    const created = await createBusinessWorkspace(firebaseUser.uid, input);
    setBusiness(created);
    setUserProfile((prev) => (prev ? { ...prev, businessId: created.id } : prev));
  };

  return (
    <WorkspaceContext.Provider
      value={{
        firebaseUser,
        authLoading,
        userProfile,
        business,
        businessLoading,
        suppliers,
        products,
        documents,
        processingJobs,
        transactions,
        businessEvents,
        discrepancies,
        reviewActions,
        dataError,
        signInWithGoogle,
        logout,
        setupBusiness,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used within WorkspaceProvider.');
  return ctx;
}
