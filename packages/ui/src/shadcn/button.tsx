'use client';

import * as React from 'react';

import { cn } from '#lib/utils';
import { Button as ButtonPrimitive } from '@base-ui/react/button';
import { type VariantProps, cva } from 'class-variance-authority';
import { Slot } from 'radix-ui';

const buttonVariants = cva(
  "focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow,opacity,transform] outline-none select-none focus-visible:ring-[3px] disabled:pointer-events-none disabled:opacity-50 aria-invalid:ring-[3px] data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        custom: '',
        // `hover:bg-primary/80` composited the fill toward whatever is behind
        // it, and for a filled button that means lightening it. Light text on a
        // lightened fill loses contrast: at 80% the pair falls from 5.06:1 to
        // 3.48:1, under the 4.5 floor, so the button was least readable exactly
        // while someone was pointing at it. `--primary-hover` is a real token
        // per palette, chosen to move away from the foreground rather than
        // toward it.
        default: 'bg-primary text-primary-foreground hover:bg-primary-hover',
        outline:
          'border-border bg-background hover:bg-muted hover:text-foreground dark:bg-input/30 dark:border-input dark:hover:bg-input/50 aria-expanded:bg-muted aria-expanded:text-foreground shadow-xs',
        secondary:
          'bg-secondary text-secondary-foreground hover:bg-secondary/80 aria-expanded:bg-secondary aria-expanded:text-secondary-foreground',
        ghost:
          'hover:bg-muted hover:text-foreground dark:hover:bg-muted/50 aria-expanded:bg-muted aria-expanded:text-foreground',
        destructive:
          'bg-destructive/10 hover:bg-destructive/20 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-destructive/20 text-destructive focus-visible:border-destructive/40 dark:hover:bg-destructive/30',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        custom: '',
        default:
          'h-control gap-1.5 px-2.5 in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pe-2 has-data-[icon=inline-start]:ps-2',
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),8px)] px-2 text-xs in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pe-1.5 has-data-[icon=inline-start]:ps-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: 'h-8 gap-1 rounded-[min(var(--radius-md),10px)] px-2.5 in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pe-1.5 has-data-[icon=inline-start]:ps-1.5',
        lg: 'h-10 gap-1.5 px-2.5 has-data-[icon=inline-end]:pe-3 has-data-[icon=inline-start]:ps-3',
        icon: 'size-control',
        'icon-xs':
          "size-6 rounded-[min(var(--radius-md),8px)] in-data-[slot=button-group]:rounded-md [&_svg:not([class*='size-'])]:size-3",
        'icon-sm':
          'size-8 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-md',
        'icon-lg': 'size-10',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

type ButtonProps = Omit<ButtonPrimitive.Props, 'ref'> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean };

/**
 * A server page streams its later elements as lazy references, and the Slot in
 * radix-ui 1.4.3 renders nothing for a lazy child: links in buttons vanished
 * from long pages with no error. Slot 1.2.4 unwraps it the same way, so this
 * goes when radix-ui ships that version. React 18 has no `use`, and no such
 * children either.
 */
function resolveLazyChild(children: React.ReactNode): React.ReactNode {
  const payload = (children as { _payload?: unknown } | null | undefined)
    ?._payload;
  const use = (React as unknown as Record<string, unknown>)[' use '.trim()] as
    | ((usable: unknown) => React.ReactNode)
    | undefined;

  return use && payload && typeof payload === 'object' && 'then' in payload
    ? use(payload)
    : children;
}

// The WordPress plugin's Free edition runs on React 18, where refs passed by
// Radix asChild triggers are dropped by plain function components. Keep the
// shared button ref-transparent so popovers and menus receive a DOM anchor.
const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = 'default', size = 'default', asChild, ...props },
  ref,
) {
  const classes = cn(buttonVariants({ variant, size, className }));

  if (asChild) {
    const { children, ...rest } = props;

    return (
      <Slot.Root ref={ref} data-slot="button" className={classes} {...rest}>
        {resolveLazyChild(children as React.ReactNode)}
      </Slot.Root>
    );
  }

  return (
    <ButtonPrimitive
      ref={ref}
      data-slot="button"
      className={classes}
      {...props}
    />
  );
});

export { Button, buttonVariants };
