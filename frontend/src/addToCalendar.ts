import * as Calendar from "expo-calendar";
import { Alert, Linking, Platform } from "react-native";

import { BASE } from "@/src/api";
import { toast } from "@/src/components/ui";

type Live = { schedule_id: string; title: string; starts_at: string; host?: { username?: string; name?: string } };

type CalEvent = { title: string; startsAt: string; hours: number; alarmMin: number; notes: string; icsPath: string; filename: string; what: string };

// One tap: add an event (with an alarm) to the phone's calendar. Browsers download a calendar file instead.
export async function addEventToCalendar(x: CalEvent) {
  if (Platform.OS === "web") {
    const a = document.createElement("a");  // download the calendar file without leaving a blank tab
    a.href = `${BASE}/api${x.icsPath}`;
    a.download = x.filename;
    a.click();
    toast(`Calendar file downloaded. Open it to add the ${x.what}.`);
    return;
  }
  try {
    let perm = await Calendar.getCalendarPermissionsAsync();
    if (!perm.granted && perm.canAskAgain) perm = await Calendar.requestCalendarPermissionsAsync();
    if (!perm.granted) {
      Alert.alert("Calendar access is off", `Turn on calendar access in Settings to add ${x.what}s to your calendar.`, [
        { text: "Not now", style: "cancel" },
        { text: "Open Settings", onPress: () => Linking.openSettings() },
      ]);
      return;
    }
    const cal = Platform.OS === "ios"
      ? await Calendar.getDefaultCalendarAsync()
      : (await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT)).find((c) => c.allowsModifications && c.isPrimary)
        ?? (await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT)).find((c) => c.allowsModifications);
    if (!cal) throw new Error("No calendar found on this phone");
    const start = new Date(x.startsAt);
    await Calendar.createEventAsync(cal.id, {
      title: x.title, startDate: start, endDate: new Date(start.getTime() + x.hours * 3600000), notes: x.notes, alarms: [{ relativeOffset: -x.alarmMin }],
    });
    toast("Added to your calendar");
  } catch (e: any) {
    toast(e?.message ?? "Couldn't add to your calendar");
  }
}

export function addLiveToCalendar(x: Live, hostName?: string) {
  const who = hostName ?? x.host?.username ?? x.host?.name ?? "";
  return addEventToCalendar({ title: `${who ? `@${who} ` : ""}live: ${x.title}`, startsAt: x.starts_at, hours: 1, alarmMin: 10, notes: "Watch on VlBΞ",
    icsPath: `/scheduled-lives/${x.schedule_id}.ics`, filename: `vlbe-live-${x.schedule_id}.ics`, what: "live" });
}
