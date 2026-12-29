import Image from 'next/image';
import { cn } from '@/lib/utils';

/** Official WAFA brand logo (transparent mint W). Reads on ivory and navy. */
export function WafaLogo({
  width = 64,
  className,
  priority = false,
}: {
  width?: number;
  className?: string;
  priority?: boolean;
}) {
  return (
    <Image
      src="/wafa-logo.png"
      alt="WAFA"
      width={width}
      height={Math.round((width * 416) / 640)}
      className={cn('h-auto w-auto select-none', className)}
      priority={priority}
    />
  );
}

/** Square navy app-icon version of the WAFA mark. */
export function WafaMark({
  size = 40,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <Image
      src="/wafa-mark.png"
      alt="WAFA"
      width={size}
      height={size}
      className={cn('select-none rounded-[22%]', className)}
    />
  );
}
