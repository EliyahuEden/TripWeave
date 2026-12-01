"use client";

import Link from "next/link";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { sampleHref } from "../journey-routes";
import { request } from "../types";

export function SignIn({ next }: { next: string }) {
  const router = useRouter();
  const [showPassword, setShowPassword] = useState(false);
  const [inProgress, setInProgress] = useState(false);
  const [failure, setFailure] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inProgress) return;
    const data = new FormData(event.currentTarget);
    setInProgress(true);
    setFailure("");
    try {
      await request("/auth/login", "POST", { email: data.get("email"), password: data.get("password") });
      router.replace(next);
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "Unable to sign in.");
      setInProgress(false);
    }
  }

  return <>
    <form className="atlas-form" onSubmit={submit}>
      <label>Email<input type="email" name="email" autoComplete="email" required maxLength={320} /></label>
      <div className="password-field"><label htmlFor="sign-in-password">Password</label><div><input id="sign-in-password" type={showPassword ? "text" : "password"} name="password" autoComplete="current-password" required maxLength={128} /><button type="button" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></div>
      <Link href="/account">Forgot your password?</Link>
      {failure && <p className="message error" role="alert">{failure}</p>}
      <button className="button primary" disabled={inProgress}>Sign in <ArrowRight size={17} aria-hidden="true" /></button>
    </form>
    <div className="sign-in-links">
      <Link href={"/studio?auth=sign-up&next=" + encodeURIComponent(next)}>Create an account</Link>
      <Link href={sampleHref("lisbon")}>Try a sample itinerary</Link>
    </div>
  </>;
}
