import { Suspense } from 'react';
import { MaskArea } from '@/ui/contexts/MaskCtx';
import { AccountsPage } from '@/ui/pages/Accounts';

export default function Page() {
  return (
    <Suspense>
      <MaskArea>
        <AccountsPage />
      </MaskArea>
    </Suspense>
  );
}
