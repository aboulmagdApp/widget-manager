'use client';

import { WidgetContent, type WidgetComponentProps } from '@m.magd/widget-manager-react';

export default function Order({ payload }: WidgetComponentProps<{ orderId: string }>) {
  return <WidgetContent>الطلب رقم: {payload?.orderId ?? '—'}</WidgetContent>;
}
