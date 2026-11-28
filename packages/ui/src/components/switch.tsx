import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { cn } from "cn";

/**
 * A square switch, 36 × 20px. Off: a surface track with the control edge and
 * a muted thumb on the left. On: an accent track with the thumb on the
 * right. The state shows in the thumb's place as well as the colour.
 */
function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
	return (
		<SwitchPrimitive.Root
			data-slot="switch"
			className={cn(
				"peer group/switch relative inline-flex h-5 w-9 shrink-0 items-center rounded-none border border-input bg-card outline-none transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-checked:border-primary data-checked:bg-primary data-disabled:cursor-not-allowed data-disabled:opacity-50",
				className,
			)}
			{...props}
		>
			<SwitchPrimitive.Thumb
				data-slot="switch-thumb"
				className="pointer-events-none block size-3.5 translate-x-0.5 rounded-none bg-muted-foreground transition-transform data-checked:translate-x-[18px] data-checked:bg-primary-foreground motion-reduce:transition-none"
			/>
		</SwitchPrimitive.Root>
	);
}

export { Switch };
