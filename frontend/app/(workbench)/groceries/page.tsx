import { Suspense } from 'react';
import { GroceriesPage } from '@/ui/pages/Groceries';

export default function Page() {
  return (
    <Suspense>
      <GroceriesPage />
    </Suspense>
  );
}
