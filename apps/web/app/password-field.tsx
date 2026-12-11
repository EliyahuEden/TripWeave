"use client";
import { Eye, EyeOff } from "lucide-react";
import { useId, useState } from "react";

/** A password input with a show/hide toggle; new passwords also state the length rule up front. */
export function PasswordField({ label = "Password", isNew = false, id }: { label?: string; isNew?: boolean; id?: string }) {
  const generated = useId();
  const field = id ?? generated;
  const [shown, setShown] = useState(false);
  return <div className="password-field"><label htmlFor={field}>{label}</label>
    <div><input id={field} name="password" type={shown ? "text" : "password"} minLength={isNew ? 10 : undefined} maxLength={128} required
      autoComplete={isNew ? "new-password" : "current-password"} aria-describedby={isNew ? field + "-rule" : undefined} />
      <button type="button" aria-label={shown ? "Hide password" : "Show password"} onClick={() => setShown(!shown)}>
        {shown ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}</button></div>
    {isNew && <small id={field + "-rule"}>At least 10 characters.</small>}
  </div>;
}
