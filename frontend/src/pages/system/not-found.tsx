import { Link } from "react-router-dom";
import { Home } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Container } from "@/components/layout/container";
import { Brand } from "@/components/layout/brand";

export function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4">
      <Container size="sm" className="flex flex-col items-center gap-6 text-center">
        <Brand />
        <p className="text-6xl font-bold tracking-tight text-primary">404</p>
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">Page not found</h1>
          <p className="text-sm text-muted-foreground">
            The page you’re looking for doesn’t exist or has moved.
          </p>
        </div>
        <Button asChild leftIcon={<Home className="h-4 w-4" />}>
          <Link to="/">Back home</Link>
        </Button>
      </Container>
    </div>
  );
}
