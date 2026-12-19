import { CalendarDays, EyeOff, Fish, HandCoins, Languages, Milestone, Scale, ScanEye, Sparkles, Speech, Users, type LucideIcon } from "lucide-react";

const icons: Record<string, LucideIcon> = { CalendarDays, EyeOff, Fish, HandCoins, Languages, Milestone, Scale, ScanEye, Speech, Users };
export function AppIcon({ name, size = 16 }: { name: string; size?: number }) {
  const Icon = icons[name] ?? Sparkles;
  return <Icon size={size} aria-hidden />;
}
