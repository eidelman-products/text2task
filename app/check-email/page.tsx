import { confirmationEmail } from "@/lib/auth/confirmation-email.server";
import CheckEmailClient from "./CheckEmailClient";

export default async function CheckEmailPage() {
  return <CheckEmailClient email={await confirmationEmail("/check-email")} />;
}
