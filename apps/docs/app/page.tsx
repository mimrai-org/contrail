import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card";

export default function Home() {
  return (
    <main className="flex min-h-svh items-center justify-center p-8">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>contrail docs</CardTitle>
          <CardDescription>shadcn/ui servido desde @repo/ui</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Badge>docs</Badge>
          <Button variant="outline">Explorar</Button>
        </CardContent>
      </Card>
    </main>
  );
}
