import { Join } from '../join';
import { titled } from '../../lib/page-title.ts';

export const metadata = titled('Join your team');
export default function Accept() { return <Join />; }
