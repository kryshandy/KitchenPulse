import { FC } from 'react';

export const Skeleton: FC = ({
  className,
  width,
  height,
  ...props
}: {
  className?: string;
  width?: number | string;
  height?: number | string;
}) => {
  const size = height ? `h-${height}` : '';
  const widthClass = width ? `w-${typeof width === 'number' ? width : width}` : '';

  return (
    <div
      className={[
        'h-8 w-full rounded-md bg-muted/50',
        size,
        widthClass,
        'animate-shimmer',
        className,
      ].filter(Boolean).join(' ')}
      {...props}
    />
  );
};