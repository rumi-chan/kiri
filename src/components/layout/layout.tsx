import { ErrorBoundary } from "~/components/common/error-boundary";
import { Suspense } from "~/components/common/suspense";
import { Header } from "~/components/layout/header";
import { cn } from "~/lib/utils";
import "~/assets/styles/globals.css";

interface LayoutProps {
  readonly children: React.ReactNode;
  readonly loadingFallback?: React.ReactElement;
  readonly errorFallback?: React.ReactElement;
  readonly className?: string;
}

export const Layout = ({
  children,
  loadingFallback,
  errorFallback,
  className,
}: LayoutProps) => {
  return (
    <ErrorBoundary fallback={errorFallback}>
      <Suspense fallback={loadingFallback}>
        <LayoutContent className={className}>{children}</LayoutContent>
      </Suspense>
    </ErrorBoundary>
  );
};

const LayoutContent = ({
  children,
  className,
}: { readonly children: React.ReactNode; readonly className?: string }) => {
  return (
    <div className="flex max-h-[600px] w-[26.5rem] max-w-full flex-col overflow-hidden bg-background font-sans text-base text-foreground">
      <div className={cn("flex min-h-0 w-full flex-col gap-3 p-3", className)}>
        <Header />
        {children}
      </div>
    </div>
  );
};
