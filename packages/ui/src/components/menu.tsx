import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { cn } from "cn";

function Menu({ ...props }: MenuPrimitive.Root.Props) {
	return <MenuPrimitive.Root data-slot="menu" {...props} />;
}

function MenuTrigger({ ...props }: MenuPrimitive.Trigger.Props) {
	return <MenuPrimitive.Trigger data-slot="menu-trigger" {...props} />;
}

/**
 * The menu's popup: the dialog's surface and control edge, square, at least
 * 200px wide, 4px under its button and aligned to its right edge, kept 16px
 * inside the page. It appears and goes at once.
 */
function MenuContent({
	className,
	align = "end",
	sideOffset = 4,
	...props
}: MenuPrimitive.Popup.Props &
	Pick<MenuPrimitive.Positioner.Props, "align" | "sideOffset">) {
	return (
		<MenuPrimitive.Portal>
			<MenuPrimitive.Positioner
				className="z-50 outline-none"
				align={align}
				sideOffset={sideOffset}
				collisionPadding={16}
			>
				<MenuPrimitive.Popup
					data-slot="menu-content"
					className={cn(
						"flex min-w-[200px] flex-col rounded-none border border-input bg-card py-1 text-card-foreground outline-none",
						className,
					)}
					{...props}
				/>
			</MenuPrimitive.Positioner>
		</MenuPrimitive.Portal>
	);
}

/**
 * An item: 44px tall, 16px each side, an icon 12px before the word. The
 * highlighted one (pointer or arrow keys) has the raised fill, and keyboard
 * focus adds the 2px accent outline inside it.
 */
function MenuItem({ className, ...props }: MenuPrimitive.Item.Props) {
	return (
		<MenuPrimitive.Item
			data-slot="menu-item"
			className={cn(
				"flex h-11 cursor-default items-center gap-3 px-4 text-sm font-semibold whitespace-nowrap outline-none select-none data-highlighted:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
				className,
			)}
			{...props}
		/>
	);
}

function MenuSeparator({ className, ...props }: MenuPrimitive.Separator.Props) {
	return (
		<MenuPrimitive.Separator
			data-slot="menu-separator"
			className={cn("my-1 h-px bg-border", className)}
			{...props}
		/>
	);
}

export { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger };
