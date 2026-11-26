import * as Calendar from "expo-calendar";
import { Alert, Linking, Platform } from "react-native";

import { BASE } from "@/src/api";
import { toast } from "@/src/components/ui";

type Live = { schedule_id: string; title: string; starts_at: string; host?: { username?: string; name?: string } };

// One tap: add an upcoming live (with a 10-minute alarm) to the phone's calendar. Browsers download a calendar file instead.
export async function addLiveToCalendar(x: Live, hostName?: string) {
  if (Platform.OS === "web") {
    const a = document.createElement("a");  // download the calendar file without leaving a blank tab
    a.href = `${BASE}/api/scheduled-lives/${x.schedule_id}.ics`;
    a.download = `vlbe-live-${x.schedule_id}.ics`;
    a.click();
    toast("Calendar file downloaded. Open it to add the live.");
    return;
  }
  try {
    let perm = await Calendar.getCalendarPermissionsAsync();
    if (!perm.granted && perm.canAskAgain) perm = await Calendar.requestCalendarPermissionsAsync();
    if (!perm.granted) {
      Alert.alert("Calendar access is off", "Turn on calendar access in Settings to add lives to your calendar.", [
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
    const start = new Date(x.starts_at);
    const who = hostName ?? x.host?.username ?? x.host?.name ?? "";
    await Calendar.createEventAsync(cal.id, {
      title: `${who ? `@${who} ` : ""}live: ${x.title}`,
      startDate: start,
      endDate: new Date(start.getTime() + 3600000),
      notes: "Watch on VlBΞ",
      alarms: [{ relativeOffset: -10 }],
    });
    toast("Added to your calendar");
  } catch (e: any) {
    toast(e?.message ?? "Couldn't add to your calendar");
  }
}
