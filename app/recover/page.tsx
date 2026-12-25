import { ActionForm } from '../forms';
import { AuthFrame } from '../ui';
export default function Recover() { return <AuthFrame title="A fresh start." description="We’ll email a single-use link to reset your Neander Customer Help Desk password."><ActionForm operation="recover"><label>Business workspace<input name="workspace" autoComplete="organization" maxLength={63} required /></label><label>Email address<input name="email" type="email" autoComplete="email" maxLength={254} required /></label><button className="primary">Send recovery link ↗</button></ActionForm></AuthFrame>; }
