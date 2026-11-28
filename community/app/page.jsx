import { redirect } from "next/navigation";

// This zone has no front page of its own. It is reached through
// www.crimetimesnacks.com, which rewrites /account, /signin and /u/ to it, so the
// zone's own address used to open on its not-found page. Anyone who lands there
// is sent to the site.
export default function ZoneRoot() {
  redirect("https://www.crimetimesnacks.com/");
}
