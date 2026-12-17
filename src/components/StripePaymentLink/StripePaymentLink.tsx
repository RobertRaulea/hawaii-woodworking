import type React from 'react';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';

export const StripePaymentLink: React.FC<{ url: string }> = ({ url }) => (
  <Button asChild variant="outline" size="sm">
    <a href={url} target="_blank" rel="noopener noreferrer">
      <ExternalLink className="size-4" aria-hidden="true" />
      Deschide plata în Stripe
    </a>
  </Button>
);
