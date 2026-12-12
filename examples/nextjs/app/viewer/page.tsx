import { createWidgetManager } from '@m.magd/widget-manager-core';
import Viewer from './Viewer';

export default function ViewerPage() {
  // The core is safe to use on the server; this instance lives for one render.
  const serverSideCheck = createWidgetManager().getWidgets().length;
  return <Viewer serverWidgets={serverSideCheck} />;
}
