"use client"

import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { InfoIcon } from "lucide-react"
import { FoxEmoji } from "@/components/fox-emoji"
import "@/lib/friendly-toast"

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      icons={{
        success: (
          <FoxEmoji motion="ok" className="size-7" alt="" />
        ),
        info: (
          <InfoIcon className="size-4" />
        ),
        warning: (
          <FoxEmoji motion="sad" className="size-7" alt="" />
        ),
        error: (
          <FoxEmoji motion="sad" className="size-7" alt="" />
        ),
        loading: (
          <FoxEmoji motion="load" className="size-7" alt="" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      // Comme l'app : pile de 3, fermeture par ✕ ou par glissement.
      visibleToasts={3}
      closeButton
      toastOptions={{
        duration: 4000,
        classNames: {
          toast: "cn-toast",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
