"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, ChevronRight, PackageCheck, ShoppingBag } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useUser } from "@/lib/queries";
import { Switch } from "./liquid-glass/controls/Switch";
import { GlassButton } from "./liquid-glass/glass-button";
import { toast } from "./liquid-glass/glass-toast";
import { OrderAcceptedSweep } from "./order-accepted-sweep";
import { useRealtimeConnected } from "./realtime-provider";
import { EditorSheet, Problem } from "./shared";
import { Button } from "./ui/button";

type Notice = { id: number; kind: string; title: string; message: string; href: string; created_at: string; read: boolean };
type Inbox = {
  notifications: Notice[]; unread: number; push_key: string | null; subscribed: boolean; push_upgrade: boolean;
  push_device: string | null; push_account: string; push_test: string | null; push_error?: string | null;
};
const testResults: Record<string, string> = {
  queued: "Switch to another app now. A test alert will arrive in about 10 seconds.",
  sending: "Sending your test alert…",
  accepted: "Push service accepted the test. Waiting for this device to confirm.",
  received: "This device confirmed the test. Missing a banner or sound? Check your phone’s notification settings.",
  unconfirmed: "The push service accepted the test but the phone hasn’t confirmed it. Check the connection and notification settings.",
  stalled: "The server hasn’t sent the test. Check that the backend is running.",
  unreachable: "The server couldn’t reach the push service. Check its internet connection and retry.",
  rejected: "The push service rejected this device. Reconnect browser alerts and retry.",
  expired: "This registration expired. Reconnect browser alerts.",
};
const pushPreference = "socials-push-account";
const soundPreference = "socials-order-sound";
const promptPreference = "socials-background-alert-prompt-v2";
const LIVE_ALERT_MS = 15000;
function freshAlert(createdAt: number) {
  return Number.isFinite(createdAt) && Math.abs(Date.now() - createdAt) <= LIVE_ALERT_MS;
}
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function browserPermission(): NotificationPermission | "insecure" | "unavailable" {
  if (!window.isSecureContext) return "insecure";
  return "Notification" in window && "PushManager" in window && "serviceWorker" in navigator
    ? Notification.permission : "unavailable";
}

function appServerKey(key: string) {
  return Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), character => character.charCodeAt(0));
}

function matchesKey(subscription: PushSubscription, key: Uint8Array) {
  const activeKey = subscription.options.applicationServerKey;
  return !!activeKey && new Uint8Array(activeKey).toString() === key.toString();
}

async function savePushSubscription(subscription: PushSubscription, account: string, upgradeOnly = false) {
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error("The browser did not provide notification keys.");
  return api("/notifications/subscription", "PUT", { endpoint, keys, account, upgrade_only: upgradeOnly });
}

async function deviceId(subscription: PushSubscription) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(subscription.endpoint));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function connectDevice(publicKey: string, replace = false) {
  const registered = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
  const registration = registered.active ? registered : await navigator.serviceWorker.ready;
  const applicationServerKey = appServerKey(publicKey);
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && (replace || !matchesKey(subscription, applicationServerKey))) {
    await subscription.unsubscribe();
    subscription = null;
  }
  return subscription ?? registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
}

function setupError(error: unknown) {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.name === "NotAllowedError") return "Allow notifications for this app in your browser and phone settings.";
  if (error instanceof Error && error.name === "AbortError") return "Your browser couldn’t register with the push service. Check your internet connection and retry.";
  return "Could not connect this device to background alerts. Try again.";
}

function playSocial(audio: React.RefObject<HTMLAudioElement | null>) {
  audio.current ??= new Audio("/social-alert.wav");
  audio.current.currentTime = 0;
  return audio.current.play();
}

export function OrderNotifications() {
  const { data: user } = useUser();
  if (!user || user.role === "super_admin") return null;
  const scope = user.role === "shop_admin" ? `${user.email}:${user.shop_id}` : user.email ?? user.phone ?? "customer";
  return <NotificationCenter key={scope} scope={scope} vendor={user.role === "shop_admin"} />;
}

function NotificationCenter({ scope, vendor }: { scope: string; vendor: boolean }) {
  const router = useRouter();
  const client = useQueryClient();
  const key = useMemo(() => ["order-notifications", scope], [scope]);
  const [open, setOpen] = useState(false);
  const [live, setLive] = useState(false);
  const websocketLive = useRealtimeConnected();
  const [sound, setSound] = useState(false);
  const [soundProblem, setSoundProblem] = useState("");
  const [skipPrompt, setSkipPrompt] = useState(true);
  const [permission, setPermission] = useState<ReturnType<typeof browserPermission>>("unavailable");
  const [linked, setLinked] = useState(false);
  const [checkingDevice, setCheckingDevice] = useState(true);
  const [android, setAndroid] = useState(false);
  const [needsHomeScreen, setNeedsHomeScreen] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [acceptances, setAcceptances] = useState<number[]>([]);
  const bell = useRef<HTMLButtonElement>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const pendingSound = useRef(0);
  const spoken = useRef(new Set<string>());
  const seen = useRef<Set<number> | null>(null);
  const invited = useRef(false);
  const finishAcceptance = useCallback(() => setAcceptances(queue => queue.slice(1)), []);

  const inbox = useQuery({
    queryKey: key,
    queryFn: () => api<Inbox>("/notifications"),
    refetchInterval: query => open && ["queued", "sending", "accepted"].includes(query.state.data?.push_test ?? "")
      ? 2000 : websocketLive ? 60_000 : live ? false : 8000,
  });

  const playAlert = useCallback(async (queueIfBlocked = false) => {
    try {
      await playSocial(audio);
      pendingSound.current = 0;
      setSoundProblem("");
      return true;
    } catch (error) {
      const blocked = error instanceof DOMException && error.name === "NotAllowedError";
      pendingSound.current = queueIfBlocked && blocked ? Date.now() + 5000 : 0;
      setSoundProblem(blocked
        ? "Tap Play test sound to activate sound in this tab."
        : "The sound could not play. Check your browser’s sound settings and try again.");
      return false;
    }
  }, []);

  const announce = useCallback((tag: string) => {
    if (!sound || spoken.current.has(tag)) return;
    spoken.current.add(tag);
    if (spoken.current.size > 100) spoken.current.delete([...spoken.current][0]);
    void playAlert(document.visibilityState === "visible");
  }, [sound, playAlert]);

  useEffect(() => {
    if (!sound) return;
    audio.current ??= new Audio("/social-alert.wav");
    const receiveSound = (event: MessageEvent) => {
      const data = event.data;
      // Some browser engines omit the origin for a service-worker message.
      // Only accept it from our own same-origin service worker.
      const source = event.source;
      const ownWorker = source instanceof ServiceWorker && new URL(source.scriptURL).origin === location.origin
        && new URL(source.scriptURL).pathname === "/sw.js";
      if ((!ownWorker && event.origin !== location.origin) || data?.type !== "social-sound" || typeof data.tag !== "string") return;
      if (!Number.isFinite(data.sentAt) || Math.abs(Date.now() - data.sentAt) > 5000 ||
          (Number.isFinite(data.createdAt) && !freshAlert(data.createdAt))) return;
      announce(data.tag);
    };
    navigator.serviceWorker?.addEventListener("message", receiveSound);
    const retry = (event: Event) => {
      if (event.isTrusted && pendingSound.current > Date.now() && document.visibilityState === "visible") {
        pendingSound.current = 0;
        void playAlert(true);
      }
    };
    document.addEventListener("click", retry);
    document.addEventListener("keydown", retry);
    return () => {
      navigator.serviceWorker?.removeEventListener("message", receiveSound);
      document.removeEventListener("click", retry);
      document.removeEventListener("keydown", retry);
      pendingSound.current = 0;
      audio.current?.pause();
    };
  }, [sound, playAlert, announce]);

  useEffect(() => {
    setSound(localStorage.getItem(soundPreference) === "on");
    setSkipPrompt(localStorage.getItem(`${promptPreference}:${scope}`) === "later");
    setAndroid(/Android/i.test(navigator.userAgent));
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    setNeedsHomeScreen(ios && !window.matchMedia("(display-mode: standalone)").matches &&
      !(navigator as Navigator & { standalone?: boolean }).standalone);
    const checkPermission = () => {
      setPermission(browserPermission());
      setRevision(value => value + 1);
    };
    checkPermission();
    const resume = () => {
      if (document.visibilityState === "visible") checkPermission();
    };
    window.addEventListener("focus", checkPermission);
    window.addEventListener("pageshow", checkPermission);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("focus", checkPermission);
      window.removeEventListener("pageshow", checkPermission);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [scope]);

  useEffect(() => {
    if (websocketLive || !("EventSource" in window)) return;
    setLive(false);
    const stream = new EventSource("/api/v1/notifications/stream");
    stream.addEventListener("inbox", () => {
      setLive(true);
      void client.invalidateQueries({ queryKey: key });
    });
    stream.onerror = () => setLive(false);
    return () => {
      stream.close();
    };
  }, [client, key, websocketLive]);

  const pushKey = inbox.data?.push_key;
  const serverSubscribed = inbox.data?.subscribed;
  const pushUpgrade = inbox.data?.push_upgrade;
  const account = inbox.data?.push_account;
  const device = inbox.data?.push_device;
  const test = inbox.data?.push_test;
  const pushError = inbox.data?.push_error;
  const repair = !!pushError || test === "rejected" || test === "expired" || test === "unconfirmed";

  useEffect(() => {
    if (busy) return;
    if (permission !== "granted" || !pushKey || !account || needsHomeScreen) {
      setLinked(false);
      setCheckingDevice(false);
      return;
    }
    let active = true;
    async function verifyDevice(publicKey: string, owner: string) {
      const optedIn = localStorage.getItem(pushPreference) === owner;
      if (!optedIn && !serverSubscribed) return false;
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration) void registration.update().catch(() => {});
      let subscription = await registration?.pushManager.getSubscription();
      if (!active) return false;
      if (!subscription || !matchesKey(subscription, appServerKey(publicKey))) {
        if (!optedIn) return false;
        subscription = await connectDevice(publicKey);
      }
      const same = device === await deviceId(subscription);
      if (!active || (!same && !optedIn)) return false;
      if (!same || pushUpgrade) {
        await savePushSubscription(subscription, owner, same);
        if (active) void client.invalidateQueries({ queryKey: key });
      }
      if (active) localStorage.setItem(pushPreference, owner);
      return true;
    }
    setCheckingDevice(true);
    void verifyDevice(pushKey, account).then(
      ready => { if (active) setLinked(ready); },
      error => { if (active) { setLinked(false); setFeedback(setupError(error)); } },
    ).finally(() => { if (active) setCheckingDevice(false); });
    return () => { active = false; };
  }, [permission, pushKey, serverSubscribed, pushUpgrade, account, device, client, key, revision, busy, needsHomeScreen]);

  function close() {
    setOpen(false);
    bell.current?.focus();
  }

  function showInbox() {
    setRevision(value => value + 1);
    void inbox.refetch();
    setOpen(true);
  }

  async function markRead(item?: Notice) {
    try {
      await api(item ? `/notifications/${item.id}/read` : "/notifications/read-all", "POST");
      await client.invalidateQueries({ queryKey: key });
    } catch {
      const msg = "Could not mark notifications as read. Try again.";
      setFeedback(msg);
      toast.error(msg);
    }
  }

  useEffect(() => {
    if (!inbox.data) return;
    const previous = seen.current;
    const notices = inbox.data.notifications;
    seen.current = new Set(notices.map(item => item.id));
    if (!previous) return;
    const updates = notices.filter(item => !previous.has(item.id));
    if (!updates.length) return;
    void client.invalidateQueries({ queryKey: [vendor ? "dashboard" : "orders"] });
    const fresh = updates.filter(item => !item.read && freshAlert(Date.parse(item.created_at)));
    if (!vendor) {
      void client.invalidateQueries({ queryKey: ["order"] });
      const accepted = fresh.filter(item => item.kind === "accepted").reverse().map(item => item.id);
      if (accepted.length) setAcceptances(queue => [...queue, ...accepted]);
    }
    const [newest] = fresh;
    if (!newest) return;
    if (document.visibilityState === "hidden" && linked && permission === "granted") {
      // Android can keep a tab alive briefly after switching apps. If it does, provide
      // a system alert even when delivery through the push gateway is delayed.
      const worker = navigator.serviceWorker.controller;
      if (worker) {
        for (const { id, kind, href, created_at } of fresh) {
          worker.postMessage({ type: "background-order", id, kind, href, createdAt: Date.parse(created_at) });
        }
        // If the tab is still running, play immediately as well; the matching
        // service-worker message is deduplicated by the event tag.
      }
    }
    announce(`order-event-${newest.id}`);
    if (document.visibilityState !== "visible" || (!vendor && newest.kind === "accepted")) return;
    toast.info(newest.title, {
      description: newest.message,
      action: {
        label: "Open",
        onAction: () => {
          void markRead(newest);
          router.push(newest.href);
        },
      },
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inbox.data, client, router, vendor, announce, linked, permission]);

  const unread = inbox.data?.unread ?? 0;
  const subscribed = linked && serverSubscribed && permission === "granted";
  const needsAlerts = !!pushKey && !!account && !checkingDevice && (!subscribed || repair);
  const offerSetup = (vendor || !skipPrompt) && needsAlerts && !open;

  useEffect(() => {
    if (!offerSetup || invited.current) return;
    invited.current = true;
    toast("Enable background order alerts", {
      description: vendor ? "Without this, your shop will miss orders when the app is closed." : "Receive order notifications even when you leave the app.",
      action: {
        label: "Set up",
        onAction: () => {
          localStorage.setItem(`${promptPreference}:${scope}`, "later");
          setSkipPrompt(true);
          setOpen(true);
        },
      },
    });
  }, [offerSetup, vendor, scope]);

  async function changeSound(enable = !sound) {
    pendingSound.current = 0;
    if (!enable) {
      audio.current?.pause();
      setSound(false);
      setSoundProblem("");
      localStorage.removeItem(soundPreference);
      setFeedback("");
      toast("Order alert sound turned off");
      return;
    }
    if (await playAlert()) {
      localStorage.setItem(soundPreference, "on");
      setSound(true);
      const msg = "The Social sound is on in this app.";
      setFeedback(msg);
      toast.success("Sound alerts enabled", { description: msg });
    }
  }

  function testSound() {
    pendingSound.current = 0;
    void playAlert();
  }

  async function testBackground() {
    setBusy(true);
    setFeedback("");
    try {
      await api("/notifications/test", "POST");
      await inbox.refetch();
    } catch (error) {
      setFeedback(error instanceof ApiError ? error.message : "Could not schedule the test. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function changeBrowserAlerts(enable: boolean, replace = false) {
    setBusy(true);
    setFeedback("");
    try {
      if (enable) {
        const publicKey = pushKey;
        if (!publicKey || !account) throw new Error("Browser alerts are unavailable.");
        const choice = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
        setPermission(choice);
        if (choice !== "granted") {
          const msg = choice === "denied" ? "Allow notifications in Chrome’s site settings." : "You can turn on browser alerts anytime.";
          setFeedback(msg);
          toast(msg);
          return;
        }
        const subscription = await connectDevice(publicKey, replace);
        await savePushSubscription(subscription, account);
        localStorage.setItem(pushPreference, account);
        setLinked(true);
        const msg = "Browser alerts are on for this device.";
        setFeedback(msg);
        toast.success(msg);
      } else {
        await api("/notifications/subscription", "DELETE");
        localStorage.removeItem(pushPreference);
        setLinked(false);
        const registration = await navigator.serviceWorker.getRegistration();
        const subscription = await registration?.pushManager.getSubscription();
        await subscription?.unsubscribe();
        const msg = "Browser alerts are off for this device.";
        setFeedback(msg);
        toast(msg);
      }
    } catch (error) {
      const msg = setupError(error);
      setFeedback(msg);
      toast.error(msg);
    } finally {
      await inbox.refetch();
      setBusy(false);
    }
  }

  return <>
    {acceptances.length > 0 && <OrderAcceptedSweep key={acceptances[0]} onFinish={finishAcceptance} />}
    <span className="notification-bell-wrap">
      <GlassButton
        ref={bell}
        size="lg"
        className="notification-bell w-12 px-0"
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        title={needsAlerts ? "Background alerts not connected — enable notifications" : "Notifications"}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={showInbox}
      >
        <Bell size={18} aria-hidden="true" />
      </GlassButton>
      {unread > 0 && <span className="notification-badge" aria-hidden="true">{Math.min(unread, 99)}</span>}
      {needsAlerts && <span className="notification-setup-badge" role="status" aria-label="Background alerts need setup">Alerts off</span>}
    </span>
    {open && <EditorSheet title="Notifications" pending={false} close={close}>
      <section className="notification-settings" aria-label="Alert settings">
        <div className="notification-browser">
          <strong>Browser alerts</strong>
          <p>{inbox.isPending ? "Checking browser alerts."
            : inbox.error ? "Could not load browser alert settings. Try again below."
            : needsHomeScreen ? "On iPhone or iPad, use Share → Add to Home Screen. Open The Social’s from that icon and turn on alerts there (iOS 16.4 or later)."
            : permission === "denied" ? "Allow notifications in your browser and phone settings."
            : permission === "insecure" ? "Open this app over HTTPS to turn on background alerts."
            : permission === "unavailable" ? "Use a supported browser or open the Home Screen app on iPhone."
            : repair ? "This device needs to reconnect to receive background alerts reliably."
            : subscribed ? "Connected on this device. Test it while using another app."
            : pushKey ? "Get a pop-up for order updates when this app is closed."
            : "Browser alerts need a Web Push key on this server."}</p>
          {subscribed && (pushError || test) && <p role="status" className="notification-test-result">{testResults[pushError ?? test ?? ""]}</p>}
        </div>
        {!inbox.isPending && !needsHomeScreen && (permission === "granted" || permission === "default") && pushKey && account &&
          <div className="notification-actions">
            {subscribed && !repair && <Button type="button" disabled={busy || test === "queued" || test === "sending"}
              onClick={() => void testBackground()}>Test in 10 seconds</Button>}
            {subscribed && repair && <Button type="button" disabled={busy || checkingDevice}
              onClick={() => void changeBrowserAlerts(true, true)}>Reconnect alerts</Button>}
            <Button type="button" variant={subscribed ? "outline" : "primary"} disabled={busy || checkingDevice} onClick={() => void changeBrowserAlerts(!subscribed)}>
              {subscribed ? "Turn off" : "Enable browser alerts"}
            </Button>
          </div>}
        {subscribed && <details className="notification-browser notification-guide">
          <summary>Getting a silent notification?</summary>
          {android ? <>
            <p>1. Long-press the test notification, tap Settings and choose Alerting for this site.</p>
            <p>2. Tap Sound and select a tone. For the spoken alert, <a className="notification-sound-download" href="/social-alert.wav" download="Social.wav">download Social.wav</a> and choose it if your phone supports custom tones.</p>
            <p>3. Turn up notification volume, check Do Not Disturb and run the test again.</p>
          </> : <p>Allow sounds for this app in your device’s notification settings. Check silent mode, notification volume and Focus or Do Not Disturb.</p>}
        </details>}
        <div className="notification-sound-setting">
          <strong>Social sound</strong>
          <p>Play “Social” while this app can play audio. When suspended or closed, it uses your device’s notification tone.</p>
          {sound && <button type="button" className="notification-sound-test" onClick={testSound}>Play test sound</button>}
          {soundProblem && <p role="status">{soundProblem}</p>}
          {android && <p><a className="notification-sound-download" href="/social-alert.wav" download="Social.wav">Download Social sound</a></p>}
        </div>
        <div className="notification-sound-switch">
          <Switch
            key={soundProblem ? `err-${soundProblem}` : "sound-switch"}
            label={sound ? "Sound on" : "Sound off"}
            labelSide="left"
            theme="light"
            size="md"
            checked={sound}
            onChange={next => void changeSound(next)}
          />
        </div>
      </section>
      {feedback && <p role="status" className="notification-feedback">{feedback}</p>}
      <div className="section-heading">
        <h3>Order activity</h3>
        {unread > 0 && <Button type="button" variant="ghost" onClick={() => void markRead()}>Mark all as read</Button>}
      </div>
      {inbox.isPending && <p role="status">Loading notifications…</p>}
      {inbox.error && <Problem message={inbox.error.message} retry={() => void inbox.refetch()} />}
      {inbox.data?.notifications.length === 0 && <p className="notification-empty">{vendor
        ? "New orders for your shop will appear here."
        : "Updates about your orders will appear here."}</p>}
      {!!inbox.data?.notifications.length && <ul className="notification-list">
        {inbox.data.notifications.map(item => <li key={item.id}>
          <Link href={item.href} className="notification-row" data-unread={!item.read} onClick={() => {
            if (!item.read) void markRead(item);
            close();
          }}>
            <span className="notification-icon" aria-hidden="true">{vendor ? <ShoppingBag size={18} /> : <PackageCheck size={18} />}</span>
            <span className="notification-copy">
              <strong>{item.title}{!item.read && <span className="notification-unread"> · Unread</span>}</strong>
              <span>{item.message}</span>
              <time dateTime={item.created_at}>{date.format(new Date(item.created_at))}</time>
            </span>
            <ChevronRight size={16} aria-hidden="true" />
          </Link>
        </li>)}
      </ul>}
    </EditorSheet>}
  </>;
}
