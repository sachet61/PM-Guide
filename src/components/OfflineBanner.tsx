import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface OfflineBannerProps {
  useSupabase?: boolean;
}

export function OfflineBanner({ useSupabase = false }: OfflineBannerProps) {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 lg:bottom-4 left-4 right-4 lg:left-auto lg:right-4 z-50 flex items-center gap-2.5 rounded-lg bg-amber-700 px-4 py-2.5 text-xs font-medium text-white shadow-lg"
    >
      <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>
        {useSupabase
          ? 'Offline — viewing last loaded data. Saving changes requires an internet connection.'
          : 'Offline mode — changes are saved on this device only.'}
      </span>
    </div>
  );
}
