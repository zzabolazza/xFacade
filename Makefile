# xFacade — portable Make entrypoints; Node handles OS-specific operations.
.DEFAULT_GOAL := help
.PHONY: help test install uninstall build-host

# Forward overrides through the environment rather than shell interpolation.
export PREFIX

help test install uninstall build-host:
	node scripts/build.mjs $@
