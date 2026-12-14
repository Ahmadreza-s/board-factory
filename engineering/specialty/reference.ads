; Board Factory reviewed passive reciprocal two-port at 50 ohms.
Options ResourceUsage=yes UseNutmegFormat=no TopDesignName="bf_series_rl.ds"
Port:Term1 p1 0 Num=1 Z=50 Ohm Noise=no
Port:Term2 p2 0 Num=2 Z=50 Ohm Noise=no
R:R1 p1 mid R=20 Ohm Noise=no
L:L1 mid p2 L=10 nH
SweepPlan:RF_sweep Start=100 MHz Stop=1000 MHz Step=100 MHz
OutputPlan:RF_output Type="Output" UseEquationNestLevel=yes EquationNestLevel=2
S_Param:RF CalcS=yes CalcY=no CalcZ=no CalcNoise=no SweepVar="freq" SweepPlan="RF_sweep" OutputPlan="RF_output"
