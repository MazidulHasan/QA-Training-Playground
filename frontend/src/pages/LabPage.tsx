import { useQuery } from "@tanstack/react-query";
import { Clock, Eye, FlaskConical, ListRestart, Radio, RefreshCw, Shuffle, Timer } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";

import { catalogApi } from "@/api/endpoints";
import type { ProductSummary } from "@/api/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/states";
import { formatMoney } from "@/lib/format";

/**
 * Test Lab: small, self-contained dynamic-element challenges for UI automation practice.
 *
 * Every challenge changes something on purpose (ids, timing, order, visibility), but always keeps a
 * stable `data-testid`. Add `?seed=<number>` to make the "random" parts repeatable, and
 * `?delay=<ms>` to change the loading delays (default 2000).
 */

/** Small deterministic PRNG (mulberry32), so `?seed=` gives the same sequence on every load. */
function generator(seed: number | null): () => number {
  if (seed === null) return Math.random;
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomId(random: () => number, prefix: string): string {
  return `${prefix}-${Math.floor(random() * 1e9).toString(36)}`;
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function LabPage() {
  const [params] = useSearchParams();
  const seedParam = params.get("seed");
  const seed = seedParam !== null && /^\d+$/.test(seedParam) ? Number(seedParam) : null;
  const delay = Math.min(Math.max(Number(params.get("delay") ?? 2000) || 0, 0), 30000);
  // A new "page load" (generation) re-runs every challenge; with a seed the result is identical.
  const [generation, setGeneration] = useState(0);
  const random = useMemo(() => generator(seed), [seed, generation]);

  const products = useQuery({
    queryKey: ["lab", "products"],
    queryFn: () => catalogApi.products({ page_size: 8, sort: "featured" }),
  });

  return (
    <div className="space-y-6" data-testid="lab-page" data-seed={seed ?? ""} data-generation={generation}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight" data-testid="lab-title">
            <FlaskConical className="size-6 text-primary" aria-hidden /> Test Lab
          </h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Dynamic-element challenges for UI automation. Ids, timing, order and visibility change on purpose; the{" "}
            <code>data-testid</code> attributes never do. Add <code>?seed=42</code> to make every random part repeatable
            and <code>?delay=500</code> to change loading delays.
          </p>
        </div>
        <Button variant="outline" onClick={() => setGeneration((g) => g + 1)} data-testid="lab-regenerate">
          <ListRestart /> Regenerate all
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-2" key={generation}>
        <DynamicIdsChallenge random={random} />
        <DelayedElementChallenge delay={delay} />
        <ShuffledListChallenge random={random} products={products.data?.items} loading={products.isLoading} error={products.error} retry={() => products.refetch()} />
        <DisappearingChallenge />
        <EnableAfterChallenge delay={delay} />
        <LiveStockChallenge products={products.data?.items} />
      </div>
    </div>
  );
}

function Challenge({ id, icon: Icon, title, goal, children }: { id: string; icon: typeof Clock; title: string; goal: ReactNode; children: ReactNode }) {
  return (
    <Card data-testid={`lab-${id}`}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Icon className="size-4.5 text-primary" aria-hidden /> {title}
        </CardTitle>
        <CardDescription>{goal}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/** 1. The `id` attributes change on every generation; test ids stay the same. */
function DynamicIdsChallenge({ random }: { random: () => number }) {
  const [clicks, setClicks] = useState<string[]>([]);
  const buttons = useMemo(
    () => ["Save", "Edit", "Delete"].map((label) => ({ label, id: randomId(random, label.toLowerCase()) })),
    [random],
  );
  return (
    <Challenge id="dynamic-ids" icon={RefreshCw} title="1. Dynamic ids" goal="Click 'Delete'. Its id changes on every load, so locate it by test id or text.">
      <div className="flex flex-wrap gap-2">
        {buttons.map(({ label, id }) => (
          <Button key={id} id={id} variant={label === "Delete" ? "danger" : "outline"} onClick={() => setClicks((c) => [...c, label])} data-testid={`lab-dynamic-${label.toLowerCase()}`}>
            {label}
          </Button>
        ))}
      </div>
      <p className="mt-3 text-sm text-muted-foreground" data-testid="lab-dynamic-result">
        {clicks.length ? `Clicked: ${clicks.join(", ")}` : "Nothing clicked yet."}
      </p>
    </Challenge>
  );
}

/** 2. Content appears only after a delay. */
function DelayedElementChallenge({ delay }: { delay: number }) {
  const [state, setState] = useState<"idle" | "loading" | "done">("idle");
  useEffect(() => {
    if (state !== "loading") return;
    const timer = window.setTimeout(() => setState("done"), delay);
    return () => window.clearTimeout(timer);
  }, [state, delay]);
  return (
    <Challenge id="delayed" icon={Clock} title="2. Delayed element" goal={`Click 'Load report' and assert on the report, which appears after ${delay} ms. Do not use fixed sleeps.`}>
      <Button onClick={() => setState("loading")} disabled={state === "loading"} data-testid="lab-delayed-start">
        Load report
      </Button>
      <div className="mt-3 min-h-10 text-sm" aria-live="polite">
        {state === "loading" && (
          <span className="flex items-center gap-2 text-muted-foreground" data-testid="lab-delayed-spinner">
            <Spinner /> Generating report…
          </span>
        )}
        {state === "done" && (
          <p className="rounded-lg bg-success-soft px-3 py-2 font-medium text-success" data-testid="lab-delayed-result">
            Report ready: 42 orders processed.
          </p>
        )}
      </div>
    </Challenge>
  );
}

/** 3. Real products, new order on every load. */
function ShuffledListChallenge({ random, products, loading, error, retry }: { random: () => number; products?: ProductSummary[]; loading: boolean; error: unknown; retry: () => void }) {
  const order = useMemo(() => (products ? shuffle(products, random) : []), [products, random]);
  return (
    <Challenge id="shuffled" icon={Shuffle} title="3. Shuffled list" goal="Find the price of a product by its SKU. The order changes on every load, so never use the row position.">
      {loading ? (
        <Spinner />
      ) : error ? (
        <ErrorState error={error} onRetry={retry} />
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border text-sm" data-testid="lab-shuffled-list">
          {order.map((product) => (
            <li key={product.id} className="flex justify-between gap-3 px-3 py-2" data-testid={`lab-shuffled-${product.sku}`} data-sku={product.sku}>
              <Link to={`/products/${product.id}`} className="truncate hover:text-primary">
                {product.name}
              </Link>
              <span className="font-medium" data-testid="lab-shuffled-price">
                {formatMoney(product.price)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Challenge>
  );
}

/** 4. A message that disappears by itself. */
function DisappearingChallenge() {
  const [visible, setVisible] = useState(false);
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!visible) return;
    const timer = window.setTimeout(() => setVisible(false), 3000);
    return () => window.clearTimeout(timer);
  }, [visible, count]);
  return (
    <Challenge id="disappearing" icon={Eye} title="4. Disappearing message" goal="Click 'Save draft' and assert the confirmation before it disappears (3 s), then assert that it is gone.">
      <Button
        variant="outline"
        onClick={() => {
          setCount((c) => c + 1);
          setVisible(true);
        }}
        data-testid="lab-disappearing-trigger"
      >
        Save draft
      </Button>
      <div className="mt-3 min-h-10">
        {visible && (
          <p className="rounded-lg bg-primary-soft px-3 py-2 text-sm font-medium text-primary" role="status" data-testid="lab-disappearing-message">
            Draft #{count} saved.
          </p>
        )}
      </div>
    </Challenge>
  );
}

/** 5. A button that only becomes enabled after a condition and a countdown. */
function EnableAfterChallenge({ delay }: { delay: number }) {
  const [accepted, setAccepted] = useState(false);
  const [ready, setReady] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    setReady(false);
    if (!accepted) return;
    const timer = window.setTimeout(() => setReady(true), delay);
    return () => window.clearTimeout(timer);
  }, [accepted, delay]);
  return (
    <Challenge id="enable-after" icon={Timer} title="5. Enabled later" goal={`Accept the terms. 'Continue' becomes enabled ${delay} ms later. Wait for the enabled state, not for time.`}>
      <Checkbox id="lab-terms" label="I accept the terms" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} data-testid="lab-enable-terms" />
      <Button className="mt-3" disabled={!ready} onClick={() => setSubmitted(true)} data-testid="lab-enable-continue">
        Continue
      </Button>
      {submitted && (
        <p className="mt-3 text-sm font-medium text-success" data-testid="lab-enable-result">
          Terms accepted.
        </p>
      )}
    </Challenge>
  );
}

/** 6. Values that update from the API while the page is open. */
function LiveStockChallenge({ products }: { products?: ProductSummary[] }) {
  const first = products?.[0];
  const stock = useQuery({
    queryKey: ["lab", "stock", first?.id],
    queryFn: () => catalogApi.product(first!.id),
    enabled: Boolean(first),
    refetchInterval: 5_000,
  });
  const [checkedAt, setCheckedAt] = useState<string>("");
  useEffect(() => {
    if (stock.dataUpdatedAt) setCheckedAt(new Date(stock.dataUpdatedAt).toLocaleTimeString());
  }, [stock.dataUpdatedAt]);
  return (
    <Challenge id="live" icon={Radio} title="6. Live data" goal="The stock below is re-read from the API every 5 seconds. Change it in Admin › Inventory and wait for the new value.">
      {!first || stock.isLoading ? (
        <Spinner />
      ) : stock.isError ? (
        <ErrorState error={stock.error} onRetry={() => stock.refetch()} />
      ) : (
        <div className="text-sm" data-testid="lab-live" data-product-id={first.id}>
          <p className="font-medium">{stock.data?.name}</p>
          <p>
            In stock: <span className="text-lg font-bold" data-testid="lab-live-stock">{stock.data?.quantity_available}</span>
          </p>
          <p className="text-xs text-muted-foreground" data-testid="lab-live-checked-at">
            Last checked {checkedAt}
          </p>
        </div>
      )}
    </Challenge>
  );
}
