import { redirect } from "next/navigation";
/** /app sends anyone who isn't signed in on to /login. */
export default function Index() { redirect("/app"); }
