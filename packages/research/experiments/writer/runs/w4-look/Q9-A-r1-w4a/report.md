**AlphaFold 3 is reported as more accurate than classical docking on familiar pockets, reaching 88.1% pose success on coronavirus main protease ligands, the highest of the methods tested, but a 2025 preprint finds physics-based docking more accurate for novel complexes [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/), [P30](https://doi.org/10.64898/2025.12.09.693161).**

On the 2025 main protease benchmark AlphaFold 3 reached 88.1% pose success with a mean ligand RMSD of 1.12 Å, and in a 2026 cross-docking study it reached 92.1% success on 127 training-set cases, close to DiffDock's 93.5% and far above GNINA 1.3's 13.6% [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/), [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558). The margin over classical docking is not quantified consistently across sources, and the sources found give no AutoDock Vina success rate to set against these AlphaFold 3 figures [P49](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking), [P50](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking), [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/). The main limit is that most reported accuracy comes from complexes similar to the training data; for novel ligands and pockets, the sources point toward physics-based docking being at least as good [P30](https://doi.org/10.64898/2025.12.09.693161), [P27](https://doi.org/10.64898/2025.12.09.693161), [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/).

## Key studies

| Study | Design and population | Intervention or comparison | Primary result | Key secondary result |
| --- | --- | --- | --- | --- |
| Cross-docking and redocking study, 2026 | Benchmark on the crossdock condition for training-set complexes of GSK-3β, BACE1 and AChE; AlphaFold 3 N = 127 [P19](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | AlphaFold 3 (receptor-independent) vs DiffDock, Boltz-2 and GNINA 1.3 rigid docking, crossdock [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P21](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | HA-RMSD ≤ 2 Å success: AlphaFold 3 92.1% (N = 127); DiffDock 93.5% (N = 92); Boltz-2 89.5% (N = 95); GNINA 1.3 rigid 13.6% (N = 125). Mean HA-RMSD 0.76 ± 1.25 Å for AlphaFold 3 vs 3.97 ± 2.56 Å for GNINA 1.3 [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | Default pose ranking: AlphaFold 3 88.2% (1.08 ± 1.71 Å); GNINA 1.3 rigid crossdock 8.0% (6.17 ± 3.67 Å) [P21](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) |
| Coronavirus Mpro comparative study, 2025 | Pose prediction benchmark for ligands against SARS-CoV-2 and MERS-CoV main protease from the ASAP Antiviral Challenge 2025 [P79](https://pubmed.ncbi.nlm.nih.gov/41429653/), [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/) | AlphaFold3, Boltz-2, DiffDock and Gnina vs Glide, AutoDock Vina and FlexS [P79](https://pubmed.ncbi.nlm.nih.gov/41429653/) | Pose success rate 88.1% and average LRMSD 1.12 Å for AlphaFold3, the highest pose accuracy reported in the study [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/) | Potency prediction from AlphaFold3 poses: MAE 0.606 and RMSE 0.813 (pIC50) for MERS-CoV Mpro; MAE 0.724 and RMSE 0.894 for SARS-CoV-2 Mpro [P81](https://pubmed.ncbi.nlm.nih.gov/41429653/) |
| LiPP benchmark | Benchmark of 311 nonredundant lipid-protein complex structures [P53](https://pubmed.ncbi.nlm.nih.gov/42268396/) | AlphaFold 3, Chai-1, RoseTTAFold AA, DiffDock-L vs AutoDock Vina [P53](https://pubmed.ncbi.nlm.nih.gov/42268396/) | RMSD < 2 Å success: AlphaFold 3 76.1%, the highest of the methods tested [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/) | AlphaFold 3 success falls to 47.2% for structures not seen during training [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/) |
| Runs N' Poses leaderboard | Co-folding benchmark of 2,073 protein-ligand systems released after 30 September 2021 [P86](https://polarishub.io/benchmarks/plinder-org/runs-n-poses) | AlphaFold3 vs Boltz-1, Chai-1 and Protenix (co-folding methods only; no classical docking arm) [P88](https://polarishub.io/benchmarks/plinder-org/runs-n-poses) | success_rate: AlphaFold3 15.068; Boltz-1 5.556; Chai-1 4.688; Protenix 1.471 (success_rate requires LDDT-PLI > 0.8 and BiSyRMSD < 2) [P88](https://polarishub.io/benchmarks/plinder-org/runs-n-poses), [P89](https://polarishub.io/benchmarks/plinder-org/runs-n-poses) | AlphaFold3 rmsd_success_rate 17.808 and mean_lddt_pli 0.304 [P88](https://polarishub.io/benchmarks/plinder-org/runs-n-poses) |

## The evidence

### Reported gains over classical docking

Benchmark papers and commentaries describe AlphaFold 3 as ahead of classical docking. The AlphaFold 3 paper states that its protein-ligand structure prediction improves greatly and that it works without a separate docking step [P69](https://pubmed.ncbi.nlm.nih.gov/PMC11168924). A 2024 blog reports that AlphaFold 3 produces significantly more pocket-aligned ligand RMSD < 2 Å poses than AutoDock Vina on the PoseBusters set (Fisher's exact test, P = 2.27 × 10⁻¹³ vs Vina) [P43](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t). A 2026 review, as reported there, gives AlphaFold 3 76.4% accuracy in protein-ligand docking on benchmark datasets, a 1.8-fold improvement over prior approaches and 50% greater accuracy than physics-based methods [P76](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). A 2025 study reports that AlphaFold 3 has a higher success rate than AutoDock Vina and RoseTTAFold All-Atom on PoseBusters, measured as ligand RMSD < 2 Å [P12](https://pubmed.ncbi.nlm.nih.gov/PMC11947795).

### Stronger classical baselines

A 2024 blog argues that out-of-the-box Vina is a weak baseline. Its open-source baseline using pocket information outperforms blind AlphaFold 3 on PoseBusters and comes much closer to pocket-specified AlphaFold 3 [P50](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking), [P51](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking). A 2025 benchmark finds deep learning cofolding methods generally outperform conventional algorithms but remain challenged by new or uncommon targets, with AlphaFold 3 performing best overall when deep MSAs are available [P3](https://pubmed.ncbi.nlm.nih.gov/PMC12851923), [P7](https://pubmed.ncbi.nlm.nih.gov/PMC12851923).

### Familiar versus novel complexes

A 2025 preprint on co-folding and docking reports that physics-based docking outperforms co-folding for novel complexes with low similarity to complexes in the PDB. Docking success depends on ligand flexibility and binding-site burial, while co-folding success depends mainly on similarity to the training set [P30](https://doi.org/10.64898/2025.12.09.693161). A 2026 preprint on cryptic pockets finds that AlphaFold 3 placed the ligand correctly in at least a few models for all but two of its test proteins, AR and AmpC, and that ligand pLDDT correlates only somewhat with ligand RMSD (R² = 0.35) [P24](https://doi.org/10.64898/2026.01.04.697564). A 2026 review reports that AlphaFold 3 struggles with ligand poses for ions and peptides and shows minimal correlation between predicted and experimental binding affinities [P77](https://pubmed.ncbi.nlm.nih.gov/PMC13099841).

## Safety

AlphaFold 3 still violates ligand chirality in about 4.4% of benchmark cases, according to a 2024 blog [P44](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t). For three test proteins some correctly placed ligands clash with the protein, affecting about 80% of models for Hsp90 in a 2026 preprint [P25](https://doi.org/10.64898/2026.01.04.697564). Severe pose failures, though infrequent, may substantially affect downstream applications such as virtual screening, fragment linking and lead optimization [P16](https://pubmed.ncbi.nlm.nih.gov/PMC13551558).

## What the evidence does not establish

### Novel ligands and pockets

Most reported accuracy comes from complexes resembling the training data. For the lipid set, AlphaFold 3 success falls from 76.1% to 47.2% on structures unseen in training, and the 92.1% crossdock figure is for training-set cases [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/), [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558). Whether AlphaFold 3 beats docking on novel targets is not settled: the 2025 preprint reports docking ahead, while the other sources report AlphaFold 3 ahead on benchmarks drawn largely from the PDB [P30](https://doi.org/10.64898/2025.12.09.693161), [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/).

### Disagreement on the size of the gain

Estimates of the advantage over classical docking differ: a 2026 review reports 50% greater accuracy, a 2024 blog reports a significant gain over Vina, and a 2024 blog reports that a pocket-informed Vina-based baseline matches much of AlphaFold 3's accuracy. The gap depends on how strong the docking baseline is [P76](https://pubmed.ncbi.nlm.nih.gov/PMC13099841), [P43](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t), [P50](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking).

### Confidence and affinity

AlphaFold 3 gives a pose and a confidence but no binding affinity, and it performs poorly on test sets after training, which suggests memorization [P43](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t), [P77](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). Confidence calibration is uncertain: the 2026 cross-docking study reports that AlphaFold 3 consistently aligned confidence with accuracy, while a 2026 review reports weak correlation with binding affinity [P15](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P77](https://pubmed.ncbi.nlm.nih.gov/PMC13099841).

### Lipids and metal ions

On lipid-protein complexes, physics-based and some AI predictors preserve physical constraints, and the 2026 LiPP benchmark states a substantial need to improve both AI- and physics-based methods for lipid binding [P53](https://pubmed.ncbi.nlm.nih.gov/42268396/), [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/).

*Searched on 12 December 2026: 12 searches of PubMed, preprint servers, the web and ClinicalTrials.gov. The newest source found is from October 2026; the newest cited, September 2026.*

## Sources

1. [A Comparative Study of Deep Learning and Classical Modeling Approaches for Protein–Ligand Binding Pose and Affinity Prediction in Coronavirus Main Proteases](https://pubmed.ncbi.nlm.nih.gov/41429653/). PubMed, 2025.
2. [Comparative Assessment of the Utility of Co-Folding and Docking for Small-Molecule Drug Design](https://doi.org/10.64898/2025.12.09.693161). bioRxiv preprint, not peer reviewed, 2025.
3. [Cross-docking and redocking reveal distinct determinants of success in physics-based and AI-driven binding pose prediction in protein–ligand complexes](https://pubmed.ncbi.nlm.nih.gov/PMC13551558). PubMed, 2026.
4. [Approaching AlphaFold 3 docking accuracy in 100 lines of code](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking). inductive.bio.
5. [The LiPP Benchmark Set for Modeling Lipid–Protein Complexes: Comparison of Co-Folding and Docking Methods](https://pubmed.ncbi.nlm.nih.gov/42268396/). PubMed, 2026.
6. [runs-n-poses | Polaris](https://polarishub.io/benchmarks/plinder-org/runs-n-poses). polarishub.io.
7. [Accurate structure prediction of biomolecular interactions with AlphaFold 3](https://pubmed.ncbi.nlm.nih.gov/PMC11168924). PubMed, 2024.
8. [What AlphaFold3 Changes for Binding and Complex Prediction — and What It Doesn't — Orbion Blog](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t). orbion.life.
9. [The transformative impact of AI-enabled AlphaFold 3: evolution, current status, and future prospects in structural biology](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). PubMed, 2026.
10. [Benchmarking HelixFold3-Predicted Holo Structures for Relative Free Energy Perturbation Calculations](https://pubmed.ncbi.nlm.nih.gov/PMC11947795). PubMed, 2025.
11. [Assessing the potential of deep learning for protein–ligand docking](https://pubmed.ncbi.nlm.nih.gov/PMC12851923). PubMed, 2025.
12. [The Influence of Ligands on AlphaFold3 Prediction of Cryptic Pockets](https://doi.org/10.64898/2026.01.04.697564). bioRxiv preprint, not peer reviewed, 2026.
