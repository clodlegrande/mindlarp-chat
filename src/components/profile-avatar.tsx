import Image from 'next/image';
import { cn } from '@/lib/utils';

export function ProfileAvatar({
  name,
  photo,
  large = false,
}: {
  name: string;
  photo: string | null;
  large?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-well font-semibold uppercase text-ink',
        large ? 'size-16 text-xl' : 'size-8 text-xs',
      )}
    >
      {photo ? (
        <Image
          src={photo}
          alt=""
          width={192}
          height={192}
          unoptimized
          className="size-full object-cover"
        />
      ) : (
        Array.from(name.trim())[0] || '?'
      )}
    </span>
  );
}
