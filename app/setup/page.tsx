import { firstSetupAvailable } from "../../lib/auth.ts";
import { AuthFrame } from "../ui";
import SetupForm from "./form";

export const dynamic = "force-dynamic";
export const metadata = { referrer: "no-referrer" } as const;

export default async function Setup() {
  if (!await firstSetupAvailable()) {
    return <AuthFrame title="Workspace setup is complete" description="Sign in with your existing workspace account." focusSignIn />;
  }
  return <AuthFrame title="Set up your support workspace" description="Use the email address you published with in Neander to create the first administrator account." focusSignIn>
    <SetupForm />
  </AuthFrame>;
}
