import type React from 'react';
import { AlertCircle } from 'lucide-react';
import { api } from '../../../../convex/_generated/api';
import type { FunctionReturnType } from 'convex/server';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

type FollowUps = FunctionReturnType<typeof api.orders.getFollowUps>;

interface FollowUpSummaryProps {
  data: FollowUps | undefined;
  error: string | null;
  active: boolean;
  onToggle: () => void;
}

export const FollowUpSummary: React.FC<FollowUpSummaryProps> = ({
  data,
  error,
  active,
  onToggle,
}) => {
  if (error)
    return (
      <Alert variant="warning" className="rounded-xl">
        <AlertDescription>
          Verificarea comenzilor cu acțiuni rămase nu este disponibilă.
          Verifică sincronizarea backendului.
        </AlertDescription>
      </Alert>
    );
  if (!data?.length) return null;
  return (
    <section aria-label="Comenzi cu acțiuni rămase">
      <Alert variant="warning" className="rounded-xl">
        <AlertCircle className="size-6" aria-hidden="true" />
        <AlertTitle>
          {data.length} comenzi anulate sau returnate au acțiuni rămase
        </AlertTitle>
        <AlertDescription className="mt-1 flex flex-wrap items-center gap-3">
          <span>
            Rambursări sau facturi care trebuie confirmate manual.
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onToggle}
          >
            {active ? 'Arată toate comenzile' : 'Arată doar acestea'}
          </Button>
        </AlertDescription>
      </Alert>
    </section>
  );
};
