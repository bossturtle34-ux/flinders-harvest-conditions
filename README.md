# Flinders Harvesting Conditions robot

Every 15 minutes this reads the current Harvest Fire Danger Index (HFDI) for each station on the
public BushLinx SA Upper North weather network (with AgByte's OK), and saves it to `data/hfdi.json`.
The Flinders Harvesting Conditions website reads that file.
