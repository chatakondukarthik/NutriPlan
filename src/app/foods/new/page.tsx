"use client";

import { FoodEditor } from "@/components/food-editor";
import { aiStatus } from "@/lib/ai/client";
import { useDbData } from "@/lib/client-store";

export default function NewFoodPage() {
  const ai = useDbData(() => {
    const status = aiStatus();
    return { enabled: status.enabled, hasKey: status.hasKey };
  }, []);
  return <FoodEditor mode="create" ai={ai} />;
}
