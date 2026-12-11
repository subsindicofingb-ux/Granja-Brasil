import { conditionBadgeLabels } from "@/lib/residents/classification";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export function ResidentConditionBadges({
  relationship,
  livesInUnit,
  conditions,
  className,
}: {
  relationship?: string | null;
  livesInUnit?: boolean | null;
  conditions?: readonly string[] | null;
  className?: string;
}) {
  const labels = conditionBadgeLabels({ relationship, livesInUnit, conditions });

  if (labels.length === 0) {
    return null;
  }

  return (
    <span className={cn("inline-flex flex-wrap gap-1", className)}>
      {labels.map((label) => (
        <Badge key={label} className="border bg-background">
          {label}
        </Badge>
      ))}
    </span>
  );
}
